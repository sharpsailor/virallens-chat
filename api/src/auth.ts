import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { NextFunction, Request, Response } from 'express';
import { env } from './env.js';
import { log } from './log.js';

declare global {
  namespace Express {
    interface Request {
      /** Supabase client acting AS the caller: RLS applies to every query. No service key anywhere. */
      sb: SupabaseClient;
      userId: string;
      token: string;
    }
  }
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return void res.status(401).json({ error: 'missing token' });

  const sb = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) {
    log('auth rejected', { reason: error?.code ?? error?.name ?? 'no user' });
    return void res.status(401).json({ error: 'invalid token' });
  }

  req.sb = sb;
  req.userId = data.user.id;
  req.token = token;
  next();
}
