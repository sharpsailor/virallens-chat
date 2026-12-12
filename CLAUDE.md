# Chat with your documents (ViralLens take-home)

Monorepo, two separate Vercel projects: `web/` (Next.js + Tailwind) and `api/` (Express, TS). Supabase = Postgres (pgvector), Auth, Storage, one Edge Function (`embed`, gte-small, 384 dims).

## Non-negotiables (each maps to a user requirement in the brief)
- **Privacy:** the API never uses a service key. All DB access goes through Sequelize inside `withUser(userId, t => ...)` (`api/src/db.ts`), which sets the caller's claims and `SET LOCAL ROLE authenticated`, so RLS applies. The API logs in as the low-privilege `app_api` role (never `postgres`), so a query outside `withUser` fails with permission denied. Always pass `transaction: t`. Never use the Supabase client for table data (it is for Auth and Storage only).
- **Schema:** `supabase/migrations/*.sql` is the source of truth (RLS, pgvector, generated columns). `api/src/models.ts` mirrors it. Never call `sequelize.sync()`. Only `match_chunks` (pgvector + RRF) is raw SQL.
- **Grounded answers:** if retrieval is weak, refuse. Never call the LLM with empty/weak context. Every cited chunk id must be validated against what was actually retrieved.
- **Untrusted documents:** document text goes in delimited tags, is described as data in the system prompt, and the model has no tools. Never render model output as HTML or auto-loading markdown images/links.
- **Size/type:** the size in `POST /docs` is client-declared; the bucket enforces limits, and ingest must re-check the real object size and the `%PDF` magic bytes before parsing.
- **Hard delete:** Storage object first, then `deleteDocument()` in `ingest.ts` (removes chunks via cascade, and answers that cited the doc with their questions).
- **Ingest runs after the response** (`api/src/ingest.ts`, `waitUntil`), 10 pages at a time. Chunks are saved as they go (not searchable until `ready`); a run past its time budget calls `/docs/:id/continue`, and `listDocs` restarts a stalled one. Status and progress live in the `documents` row; `/docs/events` (SSE) reads the DB, never process memory. No progress for 10 minutes = shown as failed.
- **Versioning:** every upload is its own document (same names allowed; stored object = name + upload time, original name in `documents.name`). Only the Replace button (`documents.replaces`) removes an older one, in the same transaction that marks the new one `ready`. A failed ingest must leave the old one intact.
- **Tables:** table chunks are kept whole with the header repeated and the headings above them prefixed; unsure parses set `low_confidence`.
- **Scanned pages:** pages with no text go through local OCR (`api/src/ocr.ts`, LiteParse, 300 pages max). All OCR text is `low_confidence`: it can misread digits.

- **Logs:** events go through `log()` (ids, counts, timings, status codes only; no file names). Never `console.error(err)` a raw error; use `safeError()` (`api/src/log.ts`). Sequelize errors contain the SQL and its parameters, i.e. document text. Never log document content, questions or answers.

- **LLM:** any OpenAI-compatible API (`api/src/llm.ts`; a free OpenRouter model first, OpenAI `gpt-4.1-mini` only when that call fails). No tools for the model; its output is untrusted and must pass `verify()`. `LLM_DATA_COLLECTION=deny` by default so providers don't retain document passages.

## Style
Boring and small. No new dependency for something a few lines can do. No abstractions with a single implementation. One runnable check for non-trivial logic.
Secrets only via env (`.env.example` lists them); never commit real values.

## Commands
`cd api && npm run dev` (port 4000) / `cd web && npm run dev` (port 3000). Typecheck: `npm run typecheck` in each.

## AI mistakes log (README needs one concrete example)
- **Storage policy matched nothing.** The AI wrote `exists (select 1 from documents d where d.storage_path = name ...)` inside a policy on `storage.objects`. Inside the subquery bare `name` resolves to `documents.name` (the filename), not `objects.name` (the path), so every upload was rejected. It typechecked, looked right in review and a security scan passed it. Caught by the end-to-end smoke test (`npm run smoke`) as a 500 on upload, and the API log showed `new row violates row-level security policy`. Fix: qualify as `objects.name`. Lesson: RLS/policy SQL needs a real run, not a read-through.
- **Sequelize `update()` on a partial row.** The AI loaded a document with `attributes: [...]` (no `id`) then called `instance.update()`; Sequelize refuses ("no primary key"). Also caught by the smoke test. Replaced with an atomic `UPDATE ... WHERE status='uploading'` (which also blocks double ingest).
- **Upload MIME type.** `uploadToSignedUrl` ignores the `contentType` option for a Blob and sends the Blob's own type, so `.md` files (empty type in many browsers) would be rejected by the bucket's mime allow-list.
- **Embedding batch size guessed, never load-tested.** The AI sent 32 chunks per call to the `embed` Edge Function (its input cap). Every test used 1-2 chunks, so all passed; the first real PDF failed with `546 WORKER_RESOURCE_LIMIT`. Caught by the user, confirmed by measuring the hosted function (6 full chunks OK, 8 fail). Now 2 per call, 4 in parallel, splitting on failure. Lesson: test with input the size of a real document.
- **Worked locally, crashed on Vercel.** The AI planned the deploy from how the API ran locally. Vercel's bundler skips packages loaded by name at run time (Sequelize's `pg`), and it picked `src/app.ts` over `src/index.ts` as the entry, so every request returned 500. Fixed with `dialectModule: pg`, lazy-loading OCR, and default-exporting from `app.ts`. Lesson: a deploy is not done until the smoke test passes against the deployed URL.
