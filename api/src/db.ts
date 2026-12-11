import { Sequelize, type Transaction } from 'sequelize';
import { env } from './env.js';

export const sequelize = new Sequelize(env.DATABASE_URL, {
  dialect: 'postgres',
  logging: false,
  pool: { max: 3 }, // serverless: many instances, keep each one small
  define: { underscored: true },
  // ponytail: without DATABASE_CA the TLS cert is not verified; set it (Supabase dashboard > Database > SSL) to close that.
  dialectOptions: { ssl: env.DATABASE_CA ? { ca: env.DATABASE_CA } : { rejectUnauthorized: false } },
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
