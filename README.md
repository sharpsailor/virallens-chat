# Chat with your documents

**Upload your own documents and ask questions about them. Every answer shows the passage it came from, and if the documents don't say, you're told that instead.**

### [▶ Open the live app](https://virallens-chat-web.vercel.app)

Create an account, upload a PDF, text or Markdown file, and ask. **Demo video:** [watch on Google Drive](https://drive.google.com/file/d/11Fog-cl8a1PIEXFTHd3TCtgDZ0jpqGJu/view?usp=sharing)

![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20pgvector-3FCF8E?logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/deployed-Vercel-000000?logo=vercel&logoColor=white)

![A cited answer, with a warning on the one that came from a scanned page](docs/screenshot-chat.png)

The retrieval pipeline is written from scratch: no chat-with-your-documents template, no RAG framework, no hosted parser.

## The six user requirements

| What users said | How it is handled |
|---|---|
| A wrong answer is worse than none, and I need sources | Weak retrieval is refused without calling the model. Otherwise each citation must quote a retrieved passage word for word, or it is dropped. No surviving citation, no answer. |
| My documents are private | Row-level security on every table and a private bucket. The API has **no service key** and queries the database as the signed-in user. |
| A newer version replaces the old one | A **Replace** button. The old file is removed only once the new one is ready, so a failed upload loses nothing. |
| My PDFs are long and full of tables | Files are processed in batches of 10 pages across as many function runs as needed. Tables stay whole, keep their header row and headings, and unsure ones are flagged. |
| Other people write some of these documents | Document text is wrapped and labelled as data, the model has no tools, its output is shown as plain text, and quotes are checked in code. |
| Delete means gone | The stored file, its passages and every answer that cited it (with the question) are removed. |

## Features

| | |
|---|---|
| **Cited answers** | Each source shows the quote, file and page. **Open page** jumps to that page and highlights the line. |
| **Honest refusals** | "I couldn't find that in your documents", with the pages that were searched. |
| **Hybrid search** | Meaning (pgvector) and keywords (Postgres full-text), fused by rank. |
| **Scanned pages** | Read by OCR inside the API. The file is not sent to an OCR service, and these answers carry a "may be misread" warning. |
| **Live progress** | Upload progress and each search step (searching, found, reading, checking) as they happen. |
| **History** | Chats are saved per user. Start a new one, continue an old one, or clear everything. |
| **Safe logging** | Ids, counts and timings only. Never file names, document text, questions or answers. |

## Architecture

```mermaid
flowchart LR
    B[Browser<br/>Next.js] -->|sign in| AU[Supabase Auth]
    B -->|signed upload URL| ST[(Private Storage)]
    B -->|REST + SSE| API[Express API<br/>Vercel function]
    API -->|as the signed-in user, RLS| DB[(Postgres<br/>pgvector + full-text)]
    API -->|read and delete own files| ST
    API -->|text to vectors| EM[Edge Function<br/>gte-small]
    API -->|top passages + question| LLM[Free open model<br/>via OpenRouter]
    API -.->|only if that fails| FB[OpenAI<br/>gpt-4.1-mini]
```

### Upload

```mermaid
flowchart LR
    A[Register file] --> B[Browser uploads<br/>to Storage] --> C[Check real size<br/>and PDF header] --> D[Read 10 pages<br/>text, tables, OCR] --> E[Chunk] --> F[Embed] --> G{More pages?}
    G -->|yes, time left| D
    G -->|yes, out of time| H[Continue in a<br/>new function run] --> D
    G -->|no| I[Mark ready<br/>remove replaced file]
```

Passages are saved as they are made but are not searchable until the whole file is ready. A run that dies is restarted; a file with no progress for 10 minutes is shown as failed.

### Question

```mermaid
flowchart LR
    Q[Question] --> R[Hybrid search<br/>top 8 passages] --> S{Best similarity<br/>at least 0.80?}
    S -->|no| N[Refuse<br/>no model call]
    S -->|yes| M[Model returns JSON:<br/>answer + quotes] --> V{Quotes found<br/>word for word?}
    V -->|none| N2[Refuse]
    V -->|yes| A[Answer with sources]
```

The 0.80 cut-off comes from measurements on `gte-small`: relevant questions scored 0.855 to 0.978, off-topic ones 0.703 to 0.815. It is deliberately loose, because the quote check is the stronger guard.

## Tech stack

| Layer | Choice |
|---|---|
| Web | Next.js, Tailwind, pdf.js for the highlighted page view |
| API | Express 5 and TypeScript, Sequelize |
| Database, auth, files | Supabase (Postgres with pgvector, Auth, Storage) |
| Embeddings | `gte-small` (384 dimensions) in a Supabase Edge Function |
| PDF text and tables | `unpdf` (pdf.js) with a column-position table detector |
| OCR | LiteParse (Tesseract), runs inside the API |
| Answer model | A free open model on OpenRouter; OpenAI `gpt-4.1-mini` when that call fails. Any OpenAI-compatible API works |
| Hosting | Two Vercel projects, `web/` and `api/` (API in Tokyo, next to the database) |

## Run it locally

**You need:** Node 22 or newer, a free Supabase project, the Supabase CLI and an [OpenRouter](https://openrouter.ai/keys) key. An OpenAI key as fallback is optional.

```bash
git clone https://github.com/sharpsailor/virallens-chat.git && cd virallens-chat

supabase link --project-ref YOUR_REF
supabase db push                      # applies supabase/migrations/
supabase functions deploy embed
```

In the Supabase SQL editor, give the API's low-privilege role a password:

```sql
alter role app_api with password 'choose-a-long-one';
```

Copy the values listed in [`.env.example`](.env.example) into `api/.env` and `web/.env.local`, then:

```bash
cd api && npm install && npm run dev      # http://localhost:4000
cd web && npm install && npm run dev      # http://localhost:3000 (second terminal)
```

Two dashboard settings:

- **Project Settings → Data API: turn it off.** The app does not use it.
- **Authentication → Email → Confirm email: turn it off** unless you have set up your own mail server. Supabase's built-in sender is too limited for open sign-up.

## Try it

1. Create an account and upload a PDF with a table in it.
2. Ask something the document answers, then click **Open page** on the source.
3. Ask something it doesn't answer. You should get a refusal, not a guess.
4. Use **Replace** with an edited copy and ask again.
5. Delete the file, then look in **History**: the answers that quoted it are gone.

## Deploy

Make two Vercel projects, one with `api/` as its folder and one with `web/`.

```bash
cd api && vercel deploy --prod
cd ../web && vercel deploy --prod
```

- **api:** set everything in the `api/.env` section of `.env.example`, with `WEB_ORIGIN` set to the web URL and `API_URL` to the API's own URL. [`api/vercel.json`](api/vercel.json) sets the region and time limit and bundles the OCR binary. The build downloads the OCR language data.
- **web:** set the three `NEXT_PUBLIC_*` values.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | required | Auth, Storage and the embed function |
| `DATABASE_URL` | required | Transaction pooler, user `app_api.<project-ref>` (never `postgres`) |
| `DATABASE_CA` | required when remote | Supabase certificate; TLS is always verified |
| `WEB_ORIGIN` | required | The only origin allowed by CORS |
| `API_URL` | `http://localhost:4000` | Where the API calls itself to continue a long file |
| `LLM_API_KEY` | empty | Without it, chat cannot answer; everything else works |
| `LLM_BASE_URL`, `LLM_MODEL` | OpenRouter, `google/gemma-4-31b-it:free` | Any OpenAI-compatible endpoint |
| `LLM_DATA_COLLECTION` | `deny` | OpenRouter only: route to providers that don't retain your passages |
| `LLM_FALLBACK_API_KEY` | empty | Turns on the fallback: used when the first model is out of quota or credit, has a server error or takes over 60 s |
| `LLM_FALLBACK_BASE_URL`, `LLM_FALLBACK_MODEL` | OpenAI, `gpt-4.1-mini` | Where the fallback goes |
| `RUN_BUDGET_SECONDS` | `150` | Processing time before handing over to a new run |

## API

Every route except `/health` needs `Authorization: Bearer <Supabase access token>`.

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness |
| `GET` | `/docs` | Your documents and their status |
| `GET` | `/docs/events` | The same list, pushed while anything is processing (SSE) |
| `POST` | `/docs` | `{name, size, replaces?}` → a signed upload URL |
| `POST` | `/docs/:id/ingest` | Start processing an uploaded file |
| `POST` | `/docs/:id/continue` | Used by the API itself to carry on a long file |
| `GET` | `/docs/:id/url` | Five-minute preview link |
| `DELETE` | `/docs/:id` | Hard delete |
| `POST` | `/chat` | `{question, conversationId?}` → answer and citations; streams stages with `Accept: text/event-stream` |
| `GET`, `DELETE` | `/chat` | Read or clear your history |

## Limits

25 MB per file, 2,000 pages, about 10 million characters, 300 scanned pages. PDF, TXT and Markdown only.

## Project structure

```text
api/src/
  app.ts        routes, the question flow, error handling
  ingest.ts     batched processing, replace, delete
  parse.ts      PDF text and table detection
  ocr.ts        scanned pages
  chunk.ts      passages: tables whole, headings carried
  retrieve.ts   hybrid search
  answer.ts     prompt and citation verification
  llm.ts        model call
  db.ts         withUser(): the only way into the database
  history.ts, auth.ts, log.ts, env.ts, models.ts, names.ts, embed.ts
api/scripts/    smoke.ts (end to end), fetch-tessdata.mjs (build step)
web/            app/, components/, lib/
supabase/       migrations/ and functions/embed
```

## Testing

```bash
cd api && npm run typecheck && npm test     # 26 unit tests, no services needed
cd api && npm run smoke                     # 15 end-to-end checks against a real project
api/node_modules/.bin/tsx --test web/lib/locate.test.ts   # quote highlighting
```

The smoke test signs in as two users (`SMOKE_A_*`, `SMOKE_B_*` in `api/.env`) and checks that one cannot see, open, delete or replace the other's files, that refusals happen, and that delete and replace remove what they should. It cleans up after itself, except that the second user's history is cleared, so use test accounts. Point it at a deployment with `API_URL=https://...`.

## Decisions and trade-offs

- **Refuse rather than guess.** Some answerable questions get refused, especially ones worded very differently from the document. That is the intended direction of error.
- **The answer text is not streamed.** Nothing is shown until its quotes are checked, so you see progress steps instead of words appearing.
- **The user's own token, not a service key.** A bug in an API route still cannot read another user's rows. The cost is that background work has to finish while that token is valid.
- **Sequelize, with one raw query.** Only hybrid search is SQL (`match_chunks`); migrations, not `sync()`, own the schema.
- **Local parsing and OCR.** Files are not sent to a parsing service. Accuracy on complex tables is lower than the best paid parsers.
- **Every upload is a new document.** Names are not unique and nothing is replaced silently. The cost is that old and new versions are both searchable unless you use **Replace**.
- **Built-in embeddings.** `gte-small` is free and keeps text inside the Supabase project, but it is weak on numbers, which is why keyword search runs beside it.

## Not built, and why

| Left out | Why |
|---|---|
| Follow-up questions that rely on the previous one | Each question is searched on its own. Rewriting it from chat context adds a way to answer the wrong question. |
| Counting or totalling across a whole document | Needs structured extraction, not top-8 retrieval. |
| DOCX, spreadsheets, images | PDF and text cover the brief's cases. |
| Handwriting and non-English OCR | Accuracy would be too low to quote. |
| Sharing and teams | Nothing asked for it, and it widens the privacy surface. |
| Reranker, version history | Time. Measure retrieval quality first. |

## Biggest risks

1. **Whole-document questions can be answered partially.** Only 8 passages reach the model, so "how many" or "list all" may miss rows while each quote is still genuine.
2. **A real quote does not prove the conclusion.** The check confirms the quote exists, not that the answer follows from it. Open the page for anything that matters.
3. **Misread tables and scans.** Flagged when the parser is unsure, but a confident misread is possible.
4. **Passages leave the project to reach the model.** The top passages and your question go to the model provider on OpenRouter, or to OpenAI when the fallback is used. `LLM_DATA_COLLECTION=deny` applies only to OpenRouter; OpenAI may keep requests for a limited period under its API data policy. Deleting a file cannot recall what was already sent.
5. **No per-user rate limit.** One person can use up the free daily requests and then the paid credit for everyone. Free Supabase projects also pause when idle.
6. **Prompt injection is limited, not solved.** A hostile document can still skew the wording of an answer about itself. It cannot trigger actions or reach other users' data.

## AI setup

Built with Claude Code. [`CLAUDE.md`](CLAUDE.md) holds the rules it had to follow, each tied to a user requirement, and a log of its mistakes.

**One place the AI was wrong.** It wrote a storage policy containing `exists (select 1 from documents d where d.storage_path = name ...)`. Inside that subquery, `name` resolves to `documents.name` (the file name), not the object's path, so **every upload was rejected**. It type-checked, read correctly and passed a security scan. The end-to-end smoke test caught it as a 500 on upload, and the log said `new row violates row-level security policy`. The fix was to write `objects.name`. Lesson: security policy SQL has to be run, not just read.

## Author

Built by **[@sharpsailor](https://github.com/sharpsailor)**.
