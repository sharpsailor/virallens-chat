import { z } from 'zod';

export const env = z
  .object({
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    ANTHROPIC_API_KEY: z.string().min(1),
    WEB_ORIGIN: z.string().url(),
    DATABASE_URL: z.string().min(1), // Supabase pooler URL, logging in as app_api
    DATABASE_CA: z.string().optional(), // Supabase CA cert (PEM) to verify TLS; see README
  })
  .parse(process.env);
