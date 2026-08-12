import { pgTable, uuid, varchar, boolean, timestamp, numeric, pgEnum, check, index, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Enums replacing string constraints in Mongoose
export const accountStatusEnum = pgEnum('account_status', ['ACTIVE', 'FROZEN', 'CLOSED']);
export const transactionStatusEnum = pgEnum('transaction_status', ['PENDING', 'COMPLETED', 'FAILED', 'REVERSED']);
export const ledgerEntryTypeEnum = pgEnum('ledger_entry_type', ['CREDIT', 'DEBIT']);

// 1. Users Table (from user.model.js)
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  isSystemUser: boolean('is_system_user').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Accounts Table (from account.model.js)
export const accounts = pgTable('accounts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  status: accountStatusEnum('status').default('ACTIVE').notNull(),
  currency: varchar('currency', { length: 10 }).default('INR').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  userStatusIdx: index('idx_accounts_user_status').on(table.userId, table.status),
}));

// 3. Transactions Table (from transaction.model.js)
export const transactions = pgTable('transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  fromAccountId: uuid('from_account_id').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
  toAccountId: uuid('to_account_id').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  status: transactionStatusEnum('status').default('PENDING').notNull(),
  idempotencyKey: varchar('idempotency_key', { length: 255 }).notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  amountCheck: check('positive_amount_check', sql`${table.amount} > 0`),
}));

// 4. Ledgers Table (from ledger.model.js)
export const ledgers = pgTable('ledgers', {
  id: uuid('id').defaultRandom().primaryKey(),
  accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
  transactionId: uuid('transaction_id').notNull().references(() => transactions.id, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  type: ledgerEntryTypeEnum('type').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  accountIdx: index('idx_ledgers_account').on(table.accountId),
  amountCheck: check('positive_ledger_amount', sql`${table.amount} > 0`),
}));

// 5. Token Blacklist Table (from blackList.model.js)
export const tokenBlacklist = pgTable('token_blacklist', {
  id: uuid('id').defaultRandom().primaryKey(),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  expiresIdx: index('idx_token_blacklist_expires').on(table.expiresAt),
}));