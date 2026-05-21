# Backend Ledger / Bank Transaction System

A Node.js, Express, and MongoDB backend for user authentication, account management, and ledger-based money transfers.

This project is built around a simple rule: balances are not stored as a mutable number on the account. Instead, every credit and debit is written to an immutable ledger, and the current balance is calculated from those ledger entries.

## Features

- User registration, login, and logout with JWT authentication.
- Cookie-based auth support, with Bearer token support from the `Authorization` header.
- Account creation and balance lookup.
- Ledger-based transfers using MongoDB transactions.
- Idempotent transfer handling using a unique `idempotencyKey`.
- Immutable ledger entries.
- Logout token blacklisting with automatic expiry.
- Email notifications for registration and successful transfers.
- System-user-only route for initial funding.

## Tech Stack

- Node.js
- Express 5
- MongoDB + Mongoose
- JWT for auth
- bcryptjs for password hashing
- cookie-parser for cookie auth
- nodemailer for email notifications

## Project Structure

```text
server.js
src/
  app.js
  config/
    db.js
  controllers/
    account.controller.js
    auth.controller.js
    transaction.controller.js
  middleware/
    auth.middleware.js
  models/
    account.model.js
    blackList.model.js
    ledger.model.js
    transaction.model.js
    user.model.js
  routes/
    account.routes.js
    auth.routes.js
    transaction.routes.js
  services/
    email.service.js
```

## Application Entry Points

- `server.js` loads environment variables, connects to MongoDB, and starts the HTTP server.
- `src/app.js` configures Express middleware and mounts the API routes.

Root health check:

```http
GET /
```

Response:

```json
"Ledger Service is up and running"
```

## Authentication

Authentication is JWT-based.

### How auth works

1. On register or login, the server creates a JWT with `userId` in the payload.
2. The token is returned in the response and also stored in an HTTP cookie named `token`.
3. Protected routes read the token from either:
   - `req.cookies.token`
   - `Authorization: Bearer <token>`
4. The token is verified with `JWT_SECRET`.
5. The user is loaded from the database and attached to `req.user`.
6. Logout adds the token to a blacklist collection so it can no longer be used.

### Token blacklist

Logout does not delete the JWT from the client automatically. Instead, the token is stored in the blacklist collection and rejected by auth middleware.

The blacklist documents expire automatically after 3 days.

## API Reference

### Auth Routes

Base path: `/api/auth`

#### POST `/api/auth/register`

Registers a new user.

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
- Hashes the password before saving.
- Generates a JWT.
- Sets the `token` cookie.
- Sends a registration email.

Success response:

```json
{
  "user": {
    "_id": "...",
    "email": "alice@example.com",
    "name": "Alice"
  },
  "token": "jwt-token"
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

Behavior:

- Verifies the email exists.
- Compares the password against the hashed password.
- Issues a new JWT.
- Sets the `token` cookie.

#### POST `/api/auth/logout`

Logs out the user by blacklisting the current token.

Auth:

- Token from cookie or `Authorization` header.

Behavior:

- Adds the token to the blacklist collection.
- Clears the `token` cookie.

Success response:

```json
{
  "message": "User logged out successfully"
}
```

---

### Account Routes

Base path: `/api/accounts`

All account routes require auth.

#### POST `/api/accounts/`

Creates a new account for the authenticated user.

Behavior:

- Uses `req.user._id` from the auth middleware.
- Creates an account with status `ACTIVE`.
- Default currency is `INR`.

Response:

```json
{
  "account": {
    "_id": "...",
    "user": "...",
    "status": "ACTIVE",
    "currency": "INR"
  }
}
```

#### GET `/api/accounts/`

Returns all accounts owned by the authenticated user.

#### GET `/api/accounts/balance/:accountId`

Returns the balance of one of the authenticated user’s accounts.

Path parameter:

- `accountId`: MongoDB account id

Behavior:

- Verifies the account belongs to the current user.
- Calls `account.getBalance()`.
- Returns a balance calculated from ledger entries.

Response:

```json
{
  "accountId": "...",
  "balance": 2500
}
```

---

### Transaction Routes

Base path: `/api/transactions`

#### POST `/api/transactions/`

Creates a transfer between two accounts.

Auth:

- Required

Request body:

```json
{
  "fromAccount": "sender_account_id",
  "toAccount": "receiver_account_id",
  "amount": 100,
  "idempotencyKey": "unique-request-key"
}
```

Behavior:

- Validates all required fields.
- Verifies both accounts exist.
- Checks whether the same `idempotencyKey` was already used.
- Ensures both accounts are `ACTIVE`.
- Calculates the sender balance from the ledger.
- Rejects the transfer if the balance is insufficient.
- Runs the transfer inside a MongoDB session.
- Writes a `PENDING` transaction record.
- Creates one `DEBIT` ledger entry for the sender.
- Creates one `CREDIT` ledger entry for the receiver.
- Marks the transaction `COMPLETED`.
- Sends a transaction email after commit.

Success response:

```json
{
  "message": "Transaction completed successfully",
  "transaction": {
    "_id": "...",
    "fromAccount": "...",
    "toAccount": "...",
    "amount": 100,
    "status": "COMPLETED",
    "idempotencyKey": "unique-request-key"
  }
}
```

### Step-by-step flow

1. Validate the request body.
2. Verify `idempotencyKey` has not already been processed.
3. Verify both accounts are `ACTIVE`.
4. Calculate the sender’s current balance from the ledger.
5. Reject the transfer if the balance is too low.
6. Start a MongoDB session and transaction.
7. Create the transaction document with status `PENDING`.
8. Create a `DEBIT` ledger entry for the sender.
9. Create a `CREDIT` ledger entry for the receiver.
10. Mark the transaction `COMPLETED`.
11. Commit the MongoDB session.
12. Send the transaction email notification.

## Duplicate Transfer Prevention

This project prevents duplicate processing by using an idempotency key.

### What the code enforces

- Every transfer request must include `idempotencyKey`.
- `transaction.idempotencyKey` is unique in MongoDB.
- If the same key is submitted again:
  - `COMPLETED` returns the already processed transaction.
  - `PENDING` returns a processing message.
  - `FAILED` and `REVERSED` return a retry message.

### What this means in practice

- Retrying the same request with the same `idempotencyKey` will not create a second transfer.
- The client must reuse the same key for retries.
- A different key is treated as a different transfer.

### Token Blacklist

- Stores logged-out tokens
- Entries auto-expire after 3 days

## Email Notifications

The app sends emails for:

- User registration
- Successful transaction completion

Email sending is configured with Gmail OAuth2 in `src/services/email.service.js`.

## Security and Business Rules

- Passwords are hashed with bcrypt before saving.
- JWT tokens are required on protected routes.
- Blacklisted tokens are rejected.
- System funding is restricted to users with `systemUser: true`.
- Accounts must be active for transfers.
- Insufficient balances are rejected.
- Ledger entries cannot be modified after creation.

## Notes

- The application currently listens on port `3000`.
- The balance for an account is derived from the ledger, not from a stored balance field.
- Transaction email sending happens after the database commit, so a successful transfer may still complete even if the email step fails.
