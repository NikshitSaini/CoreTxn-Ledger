const { Router } = require('express');
const authMiddleware = require('../middleware/auth.middleware');
const transactionController = require("../controllers/transaction.controller")

const transactionRoutes = Router();


/**
 * @route   POST /api/transactions/
 * @desc    Transfer money from one account to another (ACID, double-entry ledger)
 * @access  Protected (requires JWT token)
 *
 * @header {string} Authorization  - Bearer <token> (required)
 *
 * @body {string} fromAccount      - UUID of the sender's account (required)
 * @body {string} toAccount        - UUID of the recipient's account (required)
 * @body {number} amount           - Amount to transfer, must be > 0 (required)
 * @body {string} idempotencyKey   - Unique key to prevent duplicate transactions (required, e.g. UUID)
 *
 * @returns {201} { message, transaction: { _id, fromAccount, toAccount, amount, status, idempotencyKey } }
 * @returns {200} Transaction already processed (idempotency key exists)
 * @returns {400} Validation error (missing fields, insufficient balance, inactive account, self-transfer)
 * @returns {401} Unauthorized — token missing or invalid
 *
 * @example POST http://localhost:3000/api/transactions/
 * Headers: { "Authorization": "Bearer <token>", "Content-Type": "application/json" }
 * Body: {
 *   "fromAccount": "550e8400-e29b-41d4-a716-446655440000",
 *   "toAccount": "660e8400-e29b-41d4-a716-446655440001",
 *   "amount": 500.00,
 *   "idempotencyKey": "txn-unique-key-123"
 * }
 */
transactionRoutes.post("/", authMiddleware.authMiddleware, transactionController.createTransaction)


/**
 * @route   POST /api/transactions/system/initial-funds
 * @desc    Grant initial funds from system account to a user account (admin only)
 * @access  Protected (requires System User JWT token — is_system_user = true)
 *
 * @header {string} Authorization  - Bearer <system-user-token> (required)
 *
 * @body {string} toAccount        - UUID of the destination account to fund (required)
 * @body {number} amount           - Amount to grant, must be > 0 (required)
 * @body {string} idempotencyKey   - Unique key to prevent duplicate grants (required, e.g. UUID)
 *
 * @returns {201} { message, transaction: { _id, fromAccount, toAccount, amount, status, idempotencyKey } }
 * @returns {200} Transaction already processed (idempotency key exists)
 * @returns {400} Validation error (missing fields, invalid account)
 * @returns {401} Unauthorized — token missing or invalid
 * @returns {403} Forbidden — user is not a system user
 *
 * @example POST http://localhost:3000/api/transactions/system/initial-funds
 * Headers: { "Authorization": "Bearer <system-user-token>", "Content-Type": "application/json" }
 * Body: {
 *   "toAccount": "550e8400-e29b-41d4-a716-446655440000",
 *   "amount": 10000.00,
 *   "idempotencyKey": "init-fund-key-456"
 * }
 */
transactionRoutes.post("/system/initial-funds", authMiddleware.authSystemUserMiddleware, transactionController.createInitialFundsTransaction)


module.exports = transactionRoutes;