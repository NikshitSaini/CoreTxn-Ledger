const express = require("express")
const authController = require("../controllers/auth.controller")

const router = express.Router()


/**
 * @route   POST /api/auth/register
 * @desc    Register a new user and create their default account
 * @access  Public
 *
 * @body {string} email    - User's email address (unique, required)
 * @body {string} password - User's password (required, min 6 chars recommended)
 * @body {string} name     - User's display name (required)
 *
 * @returns {201} { user: { _id, email, name }, token }
 * @returns {400} Missing required fields
 * @returns {422} User already exists with this email
 *
 * @example POST http://localhost:3000/api/auth/register
 * Body: { "email": "john@example.com", "password": "secret123", "name": "John Doe" }
 */
router.post("/register", authController.userRegisterController)


/**
 * @route   POST /api/auth/login
 * @desc    Authenticate an existing user and receive a JWT token
 * @access  Public
 *
 * @body {string} email    - User's registered email address (required)
 * @body {string} password - User's password (required)
 *
 * @returns {200} { user: { _id, email, name }, token }
 * @returns {400} Missing required fields
 * @returns {401} Invalid email or password
 *
 * @example POST http://localhost:3000/api/auth/login
 * Body: { "email": "john@example.com", "password": "secret123" }
 */
router.post("/login", authController.userLoginController)


/**
 * @route   POST /api/auth/logout
 * @desc    Logout user by blacklisting their current JWT token
 * @access  Public (works with or without valid token)
 *
 * @header {string} Cookie: token=<jwt> OR Authorization: Bearer <jwt>
 *
 * @returns {200} { message: "User logged out successfully" }
 *
 * @example POST http://localhost:3000/api/auth/logout
 * Headers: { "Authorization": "Bearer <token>" }
 */
router.post("/logout", authController.userLogoutController)


module.exports = router