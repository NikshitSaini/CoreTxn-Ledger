require("dotenv").config();

const app = require("./src/app");
const db = require("./src/db");

db.query("SELECT NOW()")
    .then(res => {
        console.log("Connected to PostgreSQL DB at:", res.rows[0].now);
        // Start token cleanup cron after verifying DB connection
        db.startTokenCleanupJob();
        console.log("Token cleanup job started (runs every 1 hour).");
    })
    .catch(err => {
        console.error("Error connecting to PostgreSQL DB:", err.message);
        process.exit(1);
    });

app.listen(3000, () => {
    console.log("Server is running on port 3000");
});