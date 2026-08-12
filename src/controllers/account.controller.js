const db = require('../db');

async function createAccountController(req, res) {
    const user = req.user;

    try {
        const accountRes = await db.query(
            `INSERT INTO accounts (user_id, status, currency)
             VALUES ($1, 'ACTIVE', 'INR')
             RETURNING id, user_id AS "user", status, currency, created_at AS "createdAt", updated_at AS "updatedAt"`,
            [user.id || user._id]
        );

        const account = accountRes.rows[0];
        account._id = account.id;

        return res.status(201).json({
            account
        });
    } catch (error) {
        console.error("Create account error:", error);
        return res.status(500).json({ message: "Failed to create account" });
    }
}

async function getUserAccountsController(req, res) {
    try {
        const accountsRes = await db.query(
            `SELECT id, user_id AS "user", status, currency, created_at AS "createdAt", updated_at AS "updatedAt"
             FROM accounts
             WHERE user_id = $1`,
            [req.user.id]
        );

        return res.status(200).json({
            accounts: accountsRes.rows
        });
    } catch (error) {
        console.error("Get user accounts error:", error);
        return res.status(500).json({ message: "Failed to fetch accounts" });
    }
}

async function getAccountBalanceController(req, res) {
    const { accountId } = req.params;

    try {
        const accountRes = await db.query(
            `SELECT id FROM accounts WHERE id = $1 AND user_id = $2`,
            [accountId, req.user.id || req.user._id]
        );

        if (accountRes.rows.length === 0) {
            return res.status(404).json({
                message: "Account not found"
            });
        }

        const balanceRes = await db.query(
            `SELECT 
               COALESCE(SUM(CASE WHEN type = 'CREDIT' THEN amount ELSE 0 END), 0) -
               COALESCE(SUM(CASE WHEN type = 'DEBIT' THEN amount ELSE 0 END), 0) AS balance
             FROM ledgers 
             WHERE account_id = $1`,
            [accountId]
        );

        const balance = parseFloat(balanceRes.rows[0].balance);

        return res.status(200).json({
            accountId: accountId,
            balance: balance
        });
    } catch (error) {
        console.error("Get balance error:", error);
        return res.status(500).json({ message: "Failed to calculate balance" });
    }
}

module.exports = {
    createAccountController,
    getUserAccountsController,
    getAccountBalanceController
};