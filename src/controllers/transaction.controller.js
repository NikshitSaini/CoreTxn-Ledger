const db = require('../db');
const emailService = require('../services/email.service');

const MAX_RETRIES = 3;

/**
 * Helper: checks if a PostgreSQL error is a serialization failure (40001)
 * that should be retried.
 */
function isSerializationError(error) {
  return error.code === '40001';
}

/**
 * Helper: checks if a PostgreSQL error is a unique constraint violation (23505)
 * on the idempotency_key column — meaning a concurrent request already inserted
 * the same key between our SELECT and our INSERT.
 */
function isIdempotencyConflict(error) {
  return error.code === '23505' && error.constraint && error.constraint.includes('idempotency_key');
}

/**
 * Core logic for createTransaction, wrapped so the retry loop can call it.
 * Returns the response data; throws on serialization errors for retry.
 */
async function _executeTransfer(client, fromAccount, toAccount, numericAmount, idempotencyKey) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');

  // 1. Check Idempotency Key — locks the row if it exists
  const existingTx = await client.query(
    'SELECT id, status FROM transactions WHERE idempotency_key = $1 FOR UPDATE',
    [idempotencyKey]
  );

  if (existingTx.rows.length > 0) {
    await client.query('ROLLBACK');
    return { alreadyProcessed: true, tx: existingTx.rows[0] };
  }

  // 2. Lock BOTH accounts in deterministic sorted order to prevent deadlocks
  const sortedAccountIds = [fromAccount, toAccount].sort();
  const accountsRes = await client.query(
    `SELECT id, status FROM accounts WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`,
    [sortedAccountIds[0], sortedAccountIds[1]]
  );

  if (accountsRes.rows.length !== 2) {
    await client.query('ROLLBACK');
    return { error: 400, message: "Invalid fromAccount or toAccount" };
  }

  const fromAcc = accountsRes.rows.find(a => a.id === fromAccount);
  const toAcc = accountsRes.rows.find(a => a.id === toAccount);

  if (!fromAcc || !toAcc) {
    await client.query('ROLLBACK');
    return { error: 400, message: "Invalid fromAccount or toAccount" };
  }

  if (fromAcc.status !== 'ACTIVE' || toAcc.status !== 'ACTIVE') {
    await client.query('ROLLBACK');
    return { error: 400, message: "Both fromAccount and toAccount must be ACTIVE to process transaction" };
  }

  // 3. Calculate sender's balance from ledger
  const balanceRes = await client.query(
    `SELECT 
       COALESCE(SUM(CASE WHEN type = 'CREDIT' THEN amount ELSE 0 END), 0) -
       COALESCE(SUM(CASE WHEN type = 'DEBIT' THEN amount ELSE 0 END), 0) AS balance
     FROM ledgers 
     WHERE account_id = $1`,
    [fromAccount]
  );

  const currentBalance = parseFloat(balanceRes.rows[0].balance);

  if (currentBalance < numericAmount) {
    await client.query('ROLLBACK');
    return { error: 400, message: `Insufficient balance. Current balance is ${currentBalance}. Requested amount is ${numericAmount}` };
  }

  // 4. Create Transaction Record (PENDING)
  const txInsertRes = await client.query(
    `INSERT INTO transactions (from_account_id, to_account_id, amount, idempotency_key, status)
     VALUES ($1, $2, $3, $4, 'PENDING')
     RETURNING id`,
    [fromAccount, toAccount, numericAmount, idempotencyKey]
  );
  const transactionId = txInsertRes.rows[0].id;

  // 5. Write double-entry ledger rows atomically
  await client.query(
    `INSERT INTO ledgers (account_id, transaction_id, amount, type)
     VALUES ($1, $2, $3, 'DEBIT'), ($4, $2, $3, 'CREDIT')`,
    [fromAccount, transactionId, numericAmount, toAccount]
  );

  // 6. Mark Transaction COMPLETED
  await client.query(
    `UPDATE transactions SET status = 'COMPLETED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [transactionId]
  );

  // 7. Commit
  await client.query('COMMIT');

  return { success: true, transactionId };
}

async function createTransaction(req, res) {
  const { fromAccount, toAccount, amount, idempotencyKey } = req.body;

  // --- Input Validation ---
  if (!fromAccount || !toAccount || !amount || !idempotencyKey) {
    return res.status(400).json({ message: "FromAccount, toAccount, amount and idempotencyKey are required" });
  }

  const numericAmount = parseFloat(amount);
  if (isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ message: "Amount must be a positive number greater than zero" });
  }

  if (fromAccount === toAccount) {
    return res.status(400).json({ message: "fromAccount and toAccount cannot be the same account" });
  }

  // --- Retry loop for serialization failures ---
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const client = await db.getClient();

    try {
      const result = await _executeTransfer(client, fromAccount, toAccount, numericAmount, idempotencyKey);

      // Handle already-processed idempotency key
      if (result.alreadyProcessed) {
        const tx = result.tx;
        if (tx.status === 'COMPLETED') {
          return res.status(200).json({ message: "Transaction already processed", transactionId: tx.id });
        }
        if (tx.status === 'PENDING') {
          return res.status(200).json({ message: "Transaction is still processing", transactionId: tx.id });
        }
        return res.status(409).json({ message: `Transaction has status: ${tx.status}`, transactionId: tx.id });
      }

      // Handle validation errors
      if (result.error) {
        return res.status(result.error).json({ message: result.message });
      }

      // Success — send email asynchronously
      if (req.user && req.user.email) {
        emailService.sendTransactionEmail(req.user.email, req.user.name, numericAmount, toAccount)
          .catch(err => console.error("Email dispatch failed:", err));
      }

      return res.status(201).json({
        message: "Transaction completed successfully",
        transaction: {
          _id: result.transactionId,
          fromAccount,
          toAccount,
          amount: numericAmount,
          status: "COMPLETED",
          idempotencyKey
        }
      });

    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }

      // Concurrent idempotency key race — the other request won the INSERT
      if (isIdempotencyConflict(error)) {
        // Re-fetch the winning transaction's status
        try {
          const existing = await db.query(
            'SELECT id, status FROM transactions WHERE idempotency_key = $1',
            [idempotencyKey]
          );
          if (existing.rows.length > 0) {
            const tx = existing.rows[0];
            return res.status(200).json({ message: "Transaction already processed", transactionId: tx.id });
          }
        } catch (_) { /* fall through to 500 */ }
        return res.status(500).json({ message: "Transaction processing conflict, please retry" });
      }

      // Serialization failure — retry if attempts remain
      if (isSerializationError(error) && attempt < MAX_RETRIES) {
        console.warn(`Serialization failure on attempt ${attempt}, retrying...`);
        continue;
      }

      console.error("Transaction failed, rolled back:", error);
      return res.status(500).json({ message: "Internal server error during transaction processing" });
    } finally {
      client.release();
    }
  }
}

/**
 * Core logic for initial funds, wrapped so the retry loop can call it.
 */
async function _executeInitialFunds(client, systemUserId, toAccount, numericAmount, idempotencyKey) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');

  /**
   * 1. Resolve system account ID WITHOUT locking first.
   * We need to know BOTH account IDs before locking, so we can lock
   * in sorted order — consistent with createTransaction.
   */
  const systemAccRes = await client.query(
    `SELECT id FROM accounts WHERE user_id = $1 ORDER BY id LIMIT 1`,
    [systemUserId]
  );

  if (systemAccRes.rows.length === 0) {
    await client.query('ROLLBACK');
    return { error: 400, message: "System user account not found" };
  }

  const fromAccountId = systemAccRes.rows[0].id;

  /**
   * 2. Lock BOTH accounts in deterministic sorted order.
   * This is the same ordering strategy as createTransaction —
   * prevents deadlocks when both functions operate on overlapping accounts.
   */
  const sortedIds = [fromAccountId, toAccount].sort();
  const lockedAccounts = await client.query(
    `SELECT id, status FROM accounts WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`,
    [sortedIds[0], sortedIds[1]]
  );

  if (lockedAccounts.rows.length !== 2) {
    await client.query('ROLLBACK');
    return { error: 400, message: "Invalid toAccount" };
  }

  // Ensure the destination account exists and the system account is included
  const toAcc = lockedAccounts.rows.find(a => a.id === toAccount);
  if (!toAcc) {
    await client.query('ROLLBACK');
    return { error: 400, message: "Invalid toAccount" };
  }

  // 3. Check Idempotency Key
  const existingTx = await client.query(
    'SELECT id, status FROM transactions WHERE idempotency_key = $1 FOR UPDATE',
    [idempotencyKey]
  );

  if (existingTx.rows.length > 0) {
    await client.query('ROLLBACK');
    return { alreadyProcessed: true, tx: existingTx.rows[0] };
  }

  // 4. Create transaction record
  const txInsertRes = await client.query(
    `INSERT INTO transactions (from_account_id, to_account_id, amount, idempotency_key, status)
     VALUES ($1, $2, $3, $4, 'PENDING')
     RETURNING id`,
    [fromAccountId, toAccount, numericAmount, idempotencyKey]
  );
  const transactionId = txInsertRes.rows[0].id;

  // 5. Write double-entry ledger rows
  await client.query(
    `INSERT INTO ledgers (account_id, transaction_id, amount, type)
     VALUES ($1, $2, $3, 'DEBIT'), ($4, $2, $3, 'CREDIT')`,
    [fromAccountId, transactionId, numericAmount, toAccount]
  );

  // 6. Mark COMPLETED
  await client.query(
    `UPDATE transactions SET status = 'COMPLETED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [transactionId]
  );

  await client.query('COMMIT');

  return { success: true, transactionId, fromAccountId };
}

async function createInitialFundsTransaction(req, res) {
  const { toAccount, amount, idempotencyKey } = req.body;

  if (!toAccount || !amount || !idempotencyKey) {
    return res.status(400).json({ message: "toAccount, amount and idempotencyKey are required" });
  }

  const numericAmount = parseFloat(amount);
  if (isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ message: "Amount must be a positive number greater than zero" });
  }

  const systemUserId = req.user.id;

  // --- Retry loop for serialization failures ---
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const client = await db.getClient();

    try {
      const result = await _executeInitialFunds(client, systemUserId, toAccount, numericAmount, idempotencyKey);

      if (result.alreadyProcessed) {
        const tx = result.tx;
        return res.status(200).json({
          message: `Transaction already processed with status: ${tx.status}`,
          transactionId: tx.id
        });
      }

      if (result.error) {
        return res.status(result.error).json({ message: result.message });
      }

      return res.status(201).json({
        message: "Initial funds transaction completed successfully",
        transaction: {
          _id: result.transactionId,
          fromAccount: result.fromAccountId,
          toAccount,
          amount: numericAmount,
          status: "COMPLETED",
          idempotencyKey
        }
      });

    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }

      // Concurrent idempotency key race
      if (isIdempotencyConflict(error)) {
        try {
          const existing = await db.query(
            'SELECT id, status FROM transactions WHERE idempotency_key = $1',
            [idempotencyKey]
          );
          if (existing.rows.length > 0) {
            const tx = existing.rows[0];
            return res.status(200).json({
              message: `Transaction already processed with status: ${tx.status}`,
              transactionId: tx.id
            });
          }
        } catch (_) { /* fall through */ }
        return res.status(500).json({ message: "Transaction processing conflict, please retry" });
      }

      // Serialization failure — retry
      if (isSerializationError(error) && attempt < MAX_RETRIES) {
        console.warn(`Serialization failure on attempt ${attempt}, retrying...`);
        continue;
      }

      console.error("Initial funds transaction failed:", error);
      return res.status(500).json({ message: "Failed to process initial funds transaction" });
    } finally {
      client.release();
    }
  }
}

module.exports = {
  createTransaction,
  createInitialFundsTransaction
};
