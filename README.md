# Chat with your documents

Sign up, upload PDFs/text, ask questions, get answers with citations. RAG built from scratch.

**Live:** TODO (Vercel URL) · **Demo video:** TODO

## Run it
1. Create a Supabase project. Run the files in `supabase/migrations/` in filename order in the SQL editor (or `supabase db push`).
2. In the SQL editor set a password for the API's DB role: `alter role app_api with password '...';` then use it in `DATABASE_URL`.
3. Deploy the edge function: `supabase functions deploy embed`.
4. Copy `.env.example` values into `api/.env` and `web/.env.local`.
5. `cd api && npm i && npm run dev` · `cd web && npm i && npm run dev` → http://localhost:3000

## How it works
TODO (ingest → chunk → embed → hybrid retrieve → refuse-if-weak → cited answer → citation validation)

## Decisions and trade-offs
TODO

## What I chose not to build, and why
TODO (handwriting and non-English OCR, sharing/teams, streaming, reranker, version history, DOCX)

## Biggest risks
TODO (table parsing accuracy; gte-small quality on numbers; ingest runs inside a request so huge PDFs can time out; prompt injection is mitigated, not eliminated; Supabase free tier pauses)

## AI setup
See `CLAUDE.md`. Where the AI was wrong: TODO
