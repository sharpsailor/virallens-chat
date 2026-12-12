import { BaseError } from 'sequelize';

/**
 * One-line, log-safe description of an error. Sequelize errors carry the failing SQL and its
 * parameters (= the user's document text) and DB messages can echo row values, so for those we
 * log only the class and the Postgres error code. Never pass a raw error to console.error.
 */
export function safeError(e: unknown): string {
  if (e instanceof BaseError) {
    const code = (e as { original?: { code?: string } }).original?.code;
    return `${e.name}${code ? ` [pg ${code}]` : ''}`;
  }
  return e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';
}

/**
 * One timestamped line per event. Pass ids, counts, sizes, timings and status codes only:
 * never file names, document text, questions, answers or tokens.
 */
export function log(event: string, fields: Record<string, string | number | boolean | undefined> = {}) {
  const extra = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`);
  console.log([new Date().toISOString(), event, ...extra].join(' '));
}
