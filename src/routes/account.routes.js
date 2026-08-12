const express = require("express")
const authMiddleware = require("../middleware/auth.middleware")
const accountController = require("../controllers/account.controller")

const router = express.Router()


/**
 * @route   POST /api/accounts/
 * @desc    Create a new bank account for the logged-in user
 * @access  Protected (requires JWT token)
 *
 * @header {string} Authorization - Bearer <token> (required)
 *
 * @body    No body parameters required
 *
 * @returns {201} { account: { id, user, status, currency, createdAt, updatedAt } }
 * @returns {401} Unauthorized — token missing or invalid
 *
 * @example POST http://localhost:3000/api/accounts/
 * Headers: { "Authorization": "Bearer <token>" }
 */
router.post("/", authMiddleware.authMiddleware, accountController.createAccountController)


/**
 * @route   GET /api/accounts/
 * @desc    Get all accounts belonging to the logged-in user
 * @access  Protected (requires JWT token)
 *
 * @header {string} Authorization - Bearer <token> (required)
 *
 * @body    No body parameters required
 *
 * @returns {200} { accounts: [ { id, user, status, currency, createdAt, updatedAt }, ... ] }
 * @returns {401} Unauthorized — token missing or invalid
 *
 * @example GET http://localhost:3000/api/accounts/
 * Headers: { "Authorization": "Bearer <token>" }
 */
router.get("/", authMiddleware.authMiddleware, accountController.getUserAccountsController)


/**
 * @route   GET /api/accounts/balance/:accountId
 * @desc    Get the current balance of a specific account (calculated from ledger)
 * @access  Protected (requires JWT token, must own the account)
 *
 * @header {string} Authorization - Bearer <token> (required)
 * @param  {string} accountId    - UUID of the account (in URL path)
 *
 * @returns {200} { accountId: "<uuid>", balance: 1500.00 }
 * @returns {401} Unauthorized — token missing or invalid
 * @returns {404} Account not found (or doesn't belong to user)
 *
 * @example GET http://localhost:3000/api/accounts/balance/550e8400-e29b-41d4-a716-446655440000
 * Headers: { "Authorization": "Bearer <token>" }
 */
router.get("/balance/:accountId", authMiddleware.authMiddleware, accountController.getAccountBalanceController)


module.exports = router