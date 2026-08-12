const db = require("../db");
const jwt = require("jsonwebtoken");

async function authMiddleware(req, res, next) {
    const token = req.cookies.token || req.headers.authorization?.split(" ")[ 1 ];

    if (!token) {
        return res.status(401).json({
            message: "Unauthorized access, token is missing"
        });
    }

    try {
        const isBlacklisted = await db.query(
            "SELECT 1 FROM token_blacklist WHERE token = $1",
            [token]
        );

        if (isBlacklisted.rows.length > 0) {
            return res.status(401).json({
                message: "Unauthorized access, token is invalid"
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        const userResult = await db.query(
            "SELECT id, email, name, is_system_user AS \"systemUser\" FROM users WHERE id = $1",
            [decoded.userId]
        );

        if (userResult.rows.length === 0) {
            return res.status(401).json({
                message: "Unauthorized access, user not found"
            });
        }

        const user = userResult.rows[0];
        user._id = user.id;
        req.user = user;

        return next();
    } catch (err) {
        return res.status(401).json({
            message: "Unauthorized access, token is invalid"
        });
    }
}

async function authSystemUserMiddleware(req, res, next) {
    const token = req.cookies.token || req.headers.authorization?.split(" ")[ 1 ];

    if (!token) {
        return res.status(401).json({
            message: "Unauthorized access, token is missing"
        });
    }

    try {
        const isBlacklisted = await db.query(
            "SELECT 1 FROM token_blacklist WHERE token = $1",
            [token]
        );

        if (isBlacklisted.rows.length > 0) {
            return res.status(401).json({
                message: "Unauthorized access, token is invalid"
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        const userResult = await db.query(
            "SELECT id, email, name, is_system_user AS \"systemUser\" FROM users WHERE id = $1",
            [decoded.userId]
        );

        if (userResult.rows.length === 0) {
            return res.status(401).json({
                message: "Unauthorized access, user not found"
            });
        }

        const user = userResult.rows[0];
        user._id = user.id;

        if (!user.systemUser) {
            return res.status(403).json({
                message: "Forbidden access, not a system user"
            });
        }

        req.user = user;
        return next();
    } catch (err) {
        return res.status(401).json({
            message: "Unauthorized access, token is invalid"
        });
    }
}

module.exports = {
    authMiddleware,
    authSystemUserMiddleware
};