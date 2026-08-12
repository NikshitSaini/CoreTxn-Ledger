# Backend Ledger — Bank Transaction System

A Node.js, Express, and **PostgreSQL** backend for user authentication, account management, and ledger-based money transfers using **Drizzle ORM**.

This project is built around a simple rule: **balances are not stored as a mutable number on the account**. Instead, every credit and debit is written to an **immutable ledger**, and the current balance is calculated by aggregating those ledger entries. Ledger rows are protected by a PostgreSQL trigger that blocks any `UPDATE` or `DELETE` operation at the database engine level.

## Features

- User registration, login, and logout with JWT authentication.
- Cookie-based auth support, with Bearer token support from the `Authorization` header.
- Account creation and ledger-based balance lookup.
- **ACID-compliant transfers** using PostgreSQL transactions with `REPEATABLE READ` isolation.
- **Pessimistic row-level locking** (`SELECT ... FOR UPDATE`) to prevent double-spending and race conditions.
- **Deterministic lock ordering** across all transaction functions to prevent deadlocks.
- Idempotent transfer handling using a unique `idempotencyKey` with concurrent race detection.
- **Automatic retry** on PostgreSQL serialization failures (up to 3 attempts).
- Immutable ledger entries enforced by a PostgreSQL trigger.
- Logout token blacklisting with automatic hourly cleanup.
- Email notifications for registration and successful transfers (can be disabled via env).
- System-user-only route for initial funding.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Runtime | Node.js |
| Framework | Express 5 |
| Database | PostgreSQL (Neon / local) |
| ORM / Schema | Drizzle ORM (schema definition + migrations) |
| Query Layer | Raw parameterized SQL via `pg` driver |
| Auth | JWT + bcryptjs |
| Cookies | cookie-parser |
| Email | Nodemailer (Gmail OAuth2) |

## Project Structure

```text
server.js                          # Entry point: DB health check, token cleanup cron, HTTP listen
jsconfig.json                      # VS Code CommonJS config (suppresses ESM warnings)
drizzle.config.js                  # Drizzle Kit config for migrations
drizzle/
  migrations/
    0000_magical_mother_askani.sql  # Initial schema (tables, enums, FKs, indexes, checks)
    0001_ledger_trigger.sql         # Immutability trigger on ledgers table
src/
  app.js                           # Express middleware + route mounting
  db/
    index.js                       # PostgreSQL connection pool + token cleanup job
    schema.js                      # Drizzle ORM schema (users, accounts, transactions, ledgers, token_blacklist)
  controllers/
    auth.controller.js             # Register, login, logout
    account.controller.js          # Create account, list accounts, get balance
    transaction.controller.js      # ACID money transfer + initial funds grant
  middleware/
    auth.middleware.js              # JWT verification + token blacklist check
  routes/
    auth.routes.js                 # /api/auth/*
    account.routes.js              # /api/accounts/*
    transaction.routes.js          # /api/transactions/*
  services/
    email.service.js               # Gmail OAuth2 email dispatch (toggleable)
```

## Getting Started

### Prerequisites

- Node.js ≥ 18
- PostgreSQL database (local or hosted, e.g. [Neon](https://neon.tech))

### Installation

```bash
git clone https://github.com/NikshitSaini/CoreTxn-Ledger.git
cd CoreTxn-Ledger
npm install
```

### Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```env
DATABASE_URL=postgresql://user:password@localhost:5432/bank_db
JWT_SECRET=your-secret-key-min-32-chars
ENABLE_EMAIL=false
EMAIL_USER=your-email@gmail.com
CLIENT_ID=google-oauth-client-id
CLIENT_SECRET=google-oauth-client-secret
REFRESH_TOKEN=google-oauth-refresh-token
```

> Set `ENABLE_EMAIL=true` only when you have valid Google OAuth2 credentials configured.

### Database Setup

Push the Drizzle schema to your PostgreSQL database:

```bash
npm run db:push
```

Then apply the ledger immutability trigger:

```bash
node -e "
require('dotenv').config();
const db = require('./src/db');
const fs = require('fs');
const sql = fs.readFileSync('./drizzle/migrations/0001_ledger_trigger.sql', 'utf8');
db.query(sql).then(() => { console.log('Trigger applied'); process.exit(0); });
"
```

### Run the Server

```bash
npm run dev     # Development (with nodemon auto-reload)
npm start       # Production
```

Output on success:

```
Server is running on port 3000
Connected to PostgreSQL DB at: 2026-08-13T...
Token cleanup job started (runs every 1 hour).
```

## Authentication

Authentication is JWT-based.

### How auth works

1. On register or login, the server creates a JWT with `userId` in the payload (expires in 3 days).
2. The token is returned in the response and also stored in an HTTP cookie named `token`.
3. Protected routes read the token from either:
   - `req.cookies.token`
   - `Authorization: Bearer <token>`
4. The token is verified with `JWT_SECRET`.
5. The user is loaded from PostgreSQL and attached to `req.user`.
6. Logout adds the token to the `token_blacklist` table so it can no longer be used.

### Token blacklist

Logout does not delete the JWT from the client automatically. Instead, the token is stored in the `token_blacklist` table and rejected by auth middleware on subsequent requests.

Expired tokens are automatically cleaned up every hour by a background job.

## API Reference

### Auth Routes

Base path: `/api/auth`

#### POST `/api/auth/register`

Registers a new user and creates their default account.

Request body:

```json
{
  "name": "Alice",
  "email": "alice@example.com",
  "password": "secret123"
}
```

Behavior:

- Rejects duplicate emails.
- Hashes the password with bcrypt before saving.
- Creates user + default account in a single PostgreSQL transaction.
- Generates a JWT.
- Sets the `token` cookie.
- Sends a registration email (if enabled).

Success response (201):

```json
{
  "user": {
    "_id": "uuid",
    "email": "alice@example.com",
    "name": "Alice"
  },
  "token": "eyJhbGciOiJIUzI1NiIs..."
}
```

#### POST `/api/auth/login`

Logs in an existing user.

Request body:

```json
{
  "email": "alice@example.com",
  "password": "secret123"
}
```

Success response (200):

```json
{
  "user": {
    "_id": "uuid",
    "email": "alice@example.com",
    "name": "Alice"
  },
  "token": "eyJhbGciOiJIUzI1NiIs..."
}
```

#### POST `/api/auth/logout`

Logs out the user by blacklisting the current token.

Auth: Token from cookie or `Authorization` header.

Success response (200):

```json
{
  "message": "User logged out successfully"
}
```

---

### Account Routes

Base path: `/api/accounts`

All account routes require authentication.

#### POST `/api/accounts/`

Creates a new account for the authenticated user.

- Status defaults to `ACTIVE`, currency defaults to `INR`.

Response (201):

```json
{
  "account": {
    "id": "uuid",
    "user": "user-uuid",
    "status": "ACTIVE",
    "currency": "INR",
    "createdAt": "...",
    "updatedAt": "..."
  }
}
```

#### GET `/api/accounts/`

Returns all accounts owned by the authenticated user.

Response (200):

```json
{
  "accounts": [
    { "id": "uuid", "user": "...", "status": "ACTIVE", "currency": "INR", "createdAt": "...", "updatedAt": "..." }
  ]
}
```

#### GET `/api/accounts/balance/:accountId`

Returns the balance of a specific account calculated from ledger entries.

Path parameter:

- `accountId`: UUID of the account

Response (200):

```json
{
  "accountId": "uuid",
  "balance": 2500.00
}
```

---

### Transaction Routes

Base path: `/api/transactions`

#### POST `/api/transactions/`

Creates a transfer between two accounts.

Auth: Required (Bearer token).

Request body:

```json
{
  "fromAccount": "sender-account-uuid",
  "toAccount": "receiver-account-uuid",
  "amount": 500.00,
  "idempotencyKey": "unique-request-key"
}
```

Success response (201):

```json
{
  "message": "Transaction completed successfully",
  "transaction": {
    "_id": "transaction-uuid",
    "fromAccount": "sender-account-uuid",
    "toAccount": "receiver-account-uuid",
    "amount": 500,
    "status": "COMPLETED",
    "idempotencyKey": "unique-request-key"
  }
}
```

#### POST `/api/transactions/system/initial-funds`

Grants initial funds from a system account to a user account. Requires system user authentication (`is_system_user = true`).

Request body:

```json
{
  "toAccount": "target-account-uuid",
  "amount": 10000.00,
  "idempotencyKey": "init-fund-001"
}
```

> To create a system user, run: `UPDATE users SET is_system_user = true WHERE email = 'admin@example.com';`

---

## Transaction Flow (ACID)

```
1. Validate request body (amount > 0, no self-transfer)
2. BEGIN ISOLATION LEVEL REPEATABLE READ
3. Check idempotency key (FOR UPDATE lock if exists)
4. Lock BOTH accounts in sorted UUID order (FOR UPDATE — prevents deadlocks)
5. Calculate sender balance from ledger entries
6. Reject if insufficient balance
7. INSERT transaction record (status: PENDING)
8. INSERT double-entry ledger rows (DEBIT + CREDIT) in single statement
9. UPDATE transaction status to COMPLETED
10. COMMIT
11. Send email notification asynchronously (non-blocking)
```

If PostgreSQL throws a serialization error (`40001`), the entire flow is retried up to 3 times with a fresh connection.

## Duplicate Transfer Prevention

- Every transfer request must include an `idempotencyKey`.
- The `idempotency_key` column has a `UNIQUE` constraint in PostgreSQL.
- If the same key is submitted again:
  - `COMPLETED` → returns the existing transaction (200).
  - `PENDING` → returns a processing message (200).
  - `FAILED` / `REVERSED` → returns a retry message (409).
- If two concurrent requests race with the same new key, the UNIQUE constraint catches the second INSERT, and the handler returns 200 with the winning transaction.

## Database Schema

### Tables

| Table | Purpose |
|-------|---------|
| `users` | User accounts with email, hashed password, system user flag |
| `accounts` | Bank accounts linked to users (status: ACTIVE/FROZEN/CLOSED) |
| `transactions` | Transfer records with idempotency key (status: PENDING/COMPLETED/FAILED/REVERSED) |
| `ledgers` | Immutable double-entry ledger rows (type: CREDIT/DEBIT) |
| `token_blacklist` | Blacklisted JWT tokens with expiry timestamps |

### Key Constraints

- `NUMERIC(15,2)` for all money columns (15 digits, 2 decimal places).
- `CHECK` constraints enforce positive amounts on both `transactions` and `ledgers`.
- `FOREIGN KEY` with `ON DELETE RESTRICT` prevents orphaned records.
- `UNIQUE` on `idempotency_key` prevents duplicate transfers.
- **Immutability trigger**: A PostgreSQL `BEFORE UPDATE OR DELETE` trigger on `ledgers` raises an exception, making ledger entries permanently read-only.

## Security and Business Rules

- Passwords are hashed with bcrypt (cost factor 10) before saving.
- JWT tokens are required on all protected routes.
- Blacklisted tokens are rejected by middleware.
- System funding is restricted to users with `is_system_user = true`.
- Accounts must be `ACTIVE` for transfers.
- Self-transfers (`fromAccount === toAccount`) are blocked.
- Insufficient balances are rejected before any writes occur.
- Ledger entries cannot be modified or deleted (enforced at DB engine level).
- All money transfers use `REPEATABLE READ` isolation with pessimistic `FOR UPDATE` locks.
- Deterministic lock ordering prevents deadlocks across all transaction paths.

## Email Notifications

The app can send emails for:

- User registration (welcome email)
- Successful transaction completion

Email is controlled by the `ENABLE_EMAIL` environment variable. Set to `true` to enable, `false` to disable. When disabled, all email functions are silently skipped.

Configured with Gmail OAuth2 in `src/services/email.service.js`.

## NPM Scripts

| Script | Command | Description |
|--------|---------|-------------|
| `dev` | `npx nodemon server.js` | Start with auto-reload |
| `start` | `node server.js` | Production start |
| `db:generate` | `npx drizzle-kit generate` | Generate migration files |
| `db:push` | `npx drizzle-kit push` | Push schema to database |

## Notes

- The application listens on port `3000`.
- The balance for an account is derived entirely from ledger aggregation, not from a stored field.
- Transaction email sending happens after the database commit, so a successful transfer completes even if the email fails.
- The token cleanup job runs every hour, removing expired entries from `token_blacklist`.
- The project uses CommonJS (`require`/`module.exports`) throughout. The Drizzle schema file (`schema.js`) uses ESM syntax as required by Drizzle Kit.
