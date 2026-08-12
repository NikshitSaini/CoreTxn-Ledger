const db = require('../db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const emailService = require('../services/email.service');

/**
 * User Register Controller
 * POST /api/auth/register
 */
async function userRegisterController(req, res) {
    const { email, password, name } = req.body;

    if (!email || !password || !name) {
        return res.status(400).json({
            message: "Email, password, and name are required",
            status: "failed"
        });
    }

    const client = await db.getClient();

    try {
        await client.query('BEGIN');

        // Check if user exists
        const existingUser = await client.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase().trim()]);
        if (existingUser.rows.length > 0) {
            await client.query('ROLLBACK');
            return res.status(422).json({
                message: "User already exists with email.",
                status: "failed"
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);

        const userRes = await client.query(
            `INSERT INTO users (email, name, password_hash)
             VALUES ($1, $2, $3)
             RETURNING id, email, name, is_system_user AS "systemUser", created_at AS "createdAt"`,
            [email.toLowerCase().trim(), name.trim(), passwordHash]
        );

        const newUser = userRes.rows[0];

        // Create initial default account for user
        await client.query(
            `INSERT INTO accounts (user_id, status, currency)
             VALUES ($1, 'ACTIVE', 'INR')`,
            [newUser.id]
        );

        await client.query('COMMIT');

        const token = jwt.sign({ userId: newUser.id }, process.env.JWT_SECRET, { expiresIn: "3d" });
        res.cookie("token", token, { httpOnly: true });

        // Return the response BEFORE releasing the client
        res.status(201).json({
            user: {
                _id: newUser.id,
                email: newUser.email,
                name: newUser.name
            },
            token
        });

        // Send registration email asynchronously — after response is sent
        emailService.sendRegistrationEmail(newUser.email, newUser.name)
            .catch(err => console.error("Email dispatch failed:", err));

    } catch (error) {
        await client.query('ROLLBACK');
        console.error("User registration error:", error);
        return res.status(500).json({ message: "Registration failed due to server error" });
    } finally {
        client.release();
    }
}

/**
 * User Login Controller
 * POST /api/auth/login
 */
async function userLoginController(req, res) {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required" });
    }

    try {
        const userRes = await db.query(
            'SELECT id, email, name, password_hash FROM users WHERE email = $1',
            [email.toLowerCase().trim()]
        );

        if (userRes.rows.length === 0) {
            return res.status(401).json({ message: "Email or password is INVALID" });
        }

        const user = userRes.rows[0];
        const isValidPassword = await bcrypt.compare(password, user.password_hash);

        if (!isValidPassword) {
            return res.status(401).json({ message: "Email or password is INVALID" });
        }

        const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: "3d" });
        res.cookie("token", token, { httpOnly: true });

        return res.status(200).json({
            user: {
                _id: user.id,
                email: user.email,
                name: user.name
            },
            token
        });
    } catch (error) {
        console.error("User login error:", error);
        return res.status(500).json({ message: "Login failed due to server error" });
    }
}

/**
 * User Logout Controller
 * POST /api/auth/logout
 */
async function userLogoutController(req, res) {
    const token = req.cookies.token || req.headers.authorization?.split(" ")[ 1 ];

    if (!token) {
        return res.status(200).json({ message: "User logged out successfully" });
    }

    try {
        const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

        await db.query(
            `INSERT INTO token_blacklist (token, expires_at)
             VALUES ($1, $2)
             ON CONFLICT (token) DO NOTHING`,
            [token, expiresAt]
        );
    } catch (err) {
        console.error("Error blacklisting token:", err);
    }

    res.clearCookie("token");
    return res.status(200).json({ message: "User logged out successfully" });
}

module.exports = {
    userRegisterController,
    userLoginController,
    userLogoutController
};