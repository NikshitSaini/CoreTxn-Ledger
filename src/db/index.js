const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,                   // Max clients in connection pool
  idleTimeoutMillis: 30000,  // Close idle clients after 30s
  connectionTimeoutMillis: 2000, // Fail fast if pool is exhausted
});

// Catch idle client errors to prevent unhandled rejections on connection drops
pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err.message);
});

/**
 * Periodically purge expired tokens from the blacklist.
 * Runs every hour. Prevents the table from growing unbounded.
 */
function startTokenCleanupJob() {
  setInterval(async () => {
    try {
      const result = await pool.query(
        'DELETE FROM token_blacklist WHERE expires_at < NOW()'
      );
      if (result.rowCount > 0) {
        console.log(`[TokenCleanup] Removed ${result.rowCount} expired token(s).`);
      }
    } catch (err) {
      console.error('[TokenCleanup] Failed to clean up expired tokens:', err.message);
    }
  }, 60 * 60 * 1000); // every 1 hour
}

module.exports = {
  query: (text, params) => pool.query(text, params),
  getClient: () => pool.connect(),
  startTokenCleanupJob,
};