import { z } from 'zod';

export const env = z
  .object({
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    ANTHROPIC_API_KEY: z.string().min(1),
    WEB_ORIGIN: z.string().url(),
  })
  .parse(process.env);
