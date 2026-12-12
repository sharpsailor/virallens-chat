import { z } from 'zod';

export const isLocalDb = (url: string) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname);

export const env = z
  .object({
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    ANTHROPIC_API_KEY: z.string().min(1),
    ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
    WEB_ORIGIN: z.string().url(),
    DATABASE_URL: z.string().min(1), // Supabase pooler URL, logging in as app_api
    DATABASE_CA: z.string().optional(), // Supabase CA cert (PEM, newlines may be written as \n) to verify TLS; see README
  })
  .refine((e) => e.DATABASE_CA || isLocalDb(e.DATABASE_URL), {
    message: 'DATABASE_CA is required for any non-local database (TLS is always verified).',
    path: ['DATABASE_CA'],
  })
  .parse(process.env);
