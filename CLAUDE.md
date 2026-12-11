# Chat with your documents (ViralLens take-home)

Monorepo, two separate Vercel projects: `web/` (Next.js + Tailwind) and `api/` (Express, TS). Supabase = Postgres (pgvector), Auth, Storage, one Edge Function (`embed`, gte-small, 384 dims).

## Non-negotiables (each maps to a user requirement in the brief)
- **Privacy:** the API never uses a service key. All DB access goes through Sequelize inside `withUser(userId, t => ...)` (`api/src/db.ts`), which sets the caller's claims and `SET LOCAL ROLE authenticated`, so RLS applies. The API logs in as the low-privilege `app_api` role (never `postgres`), so a query outside `withUser` fails with permission denied. Always pass `transaction: t`. Never use the Supabase client for table data (it is for Auth and Storage only).
- **Schema:** `supabase/migrations/*.sql` is the source of truth (RLS, pgvector, generated columns). `api/src/models.ts` mirrors it. Never call `sequelize.sync()`. Only `match_chunks` (pgvector + RRF) is raw SQL.
- **Grounded answers:** if retrieval is weak, refuse. Never call the LLM with empty/weak context. Every cited chunk id must be validated against what was actually retrieved.
- **Untrusted documents:** document text goes in delimited tags, is described as data in the system prompt, and the model has no tools. Never render model output as HTML or auto-loading markdown images/links.
- **Size/type:** the size in `POST /docs` is client-declared; the bucket enforces limits, and ingest must re-check the real object size and the `%PDF` magic bytes before parsing.
- **Hard delete:** Storage object first, then `deleteDocument()` in `app.ts` (removes chunks via cascade, and answers that cited the doc).
- **Versioning:** same filename replaces. Ingest inserts chunks and swaps out the old version in ONE transaction; a failed ingest must leave the old version intact.
- **Tables:** table chunks are kept whole with the header repeated; unsure parses set `low_confidence`.

- **Logs:** never `console.error(err)` a raw error; use `safeError()` (`api/src/log.ts`). Sequelize errors contain the SQL and its parameters, i.e. document text. Never log document content, questions or answers.

## Style
Boring and small. No new dependency for something a few lines can do. No abstractions with a single implementation. One runnable check for non-trivial logic.
Secrets only via env (`.env.example` lists them); never commit real values.

## Commands
`cd api && npm run dev` (port 4000) / `cd web && npm run dev` (port 3000). Typecheck: `npm run typecheck` in each.

## AI mistakes log (README needs one concrete example)
- (fill in as they happen: what the AI did, how it was caught, the fix)
