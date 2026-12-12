import { z } from 'zod';

export const isLocalDb = (url: string) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname);

export const env = z
  .object({
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    LLM_API_KEY: z.string().default(''), // empty = /chat answers 503, everything else works
    LLM_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
    LLM_MODEL: z.string().default('google/gemma-4-31b-it:free'),
    LLM_DATA_COLLECTION: z.enum(['deny', 'allow']).default('deny'), // 'allow' lets providers retain document passages
    // A second, usually paid, API used only when the first one fails (quota used up, down or too slow). Off without a key.
    LLM_FALLBACK_API_KEY: z.string().default(''),
    LLM_FALLBACK_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
    LLM_FALLBACK_MODEL: z.string().default('gpt-4.1-mini'),
    WEB_ORIGIN: z.string().url(),
    API_URL: z.string().url().default('http://localhost:4000'), // where this API reaches itself, to continue long files
    RUN_BUDGET_SECONDS: z.coerce.number().positive().default(150), // then a new run takes over (Vercel stops at 300)
    DATABASE_URL: z.string().min(1), // Supabase pooler URL, logging in as app_api
    DATABASE_CA: z.string().optional(), // Supabase CA cert (PEM, newlines may be written as \n) to verify TLS; see README
  })
  .refine((e) => e.DATABASE_CA || isLocalDb(e.DATABASE_URL), {
    message: 'DATABASE_CA is required for any non-local database (TLS is always verified).',
    path: ['DATABASE_CA'],
  })
  .parse(process.env);
