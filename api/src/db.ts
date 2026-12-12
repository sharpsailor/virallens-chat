import pg from 'pg';
import { Sequelize, type Transaction } from 'sequelize';
import { env, isLocalDb } from './env.js';

export const sequelize = new Sequelize(env.DATABASE_URL, {
  dialect: 'postgres',
  dialectModule: pg, // Sequelize loads pg by name at run time, which Vercel's bundler can't see
  logging: false,
  pool: { max: 3 }, // serverless: many instances, keep each one small
  define: { underscored: true },
  // TLS is always verified for remote databases (env.ts refuses to start without DATABASE_CA). Only a local DB skips TLS.
  dialectOptions: {
    ssl: isLocalDb(env.DATABASE_URL) ? false : { ca: env.DATABASE_CA!.replace(/\\n/g, '\n'), rejectUnauthorized: true },
  },
});

/**
 * The ONLY way to touch the database. Runs `fn` in a transaction that acts as the signed-in user:
 * the same role + claims PostgREST sets, so RLS and auth.uid() apply. Always pass `transaction: t`
 * to model calls. Outside this function the app_api role has no privileges, so a mistake fails closed.
 * Keep each call short: don't hold a transaction open across slow work (parsing, embedding).
 */
export function withUser<T>(userId: string, fn: (t: Transaction) => Promise<T>): Promise<T> {
  return sequelize.transaction(async (t) => {
    await sequelize.query(
      "select set_config('request.jwt.claims', :claims, true), set_config('role', 'authenticated', true)",
      { replacements: { claims: JSON.stringify({ sub: userId, role: 'authenticated' }) }, transaction: t },
    );
    return fn(t);
  });
}
