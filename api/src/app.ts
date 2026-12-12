import { waitUntil } from '@vercel/functions';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { buildUserMessage, MIN_SIM, NOT_FOUND, UNVERIFIED, verify, type Verified } from './answer.js';
import { withUser } from './db.js';
import { env } from './env.js';
import { clearHistory, listHistory, uploadLabel } from './history.js';
import { deleteDocument, listDocs, MAX_BYTES, processDocument } from './ingest.js';
import { storedName } from './names.js';
import { Conversation, Document, Message, MessageCitation } from './models.js';
import { ask, LlmError } from './llm.js';
import { log, safeError } from './log.js';
import { retrieve } from './retrieve.js';

export const app = express();
app.use(cors({ origin: env.WEB_ORIGIN }));
app.use(express.json({ limit: '100kb' }));

// One line per request: method, path (ids only), status, time. Never bodies, headers or query strings.
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => log('request', { method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, user: req.userId?.slice(0, 8) }));
  next();
});

app.get('/health', (_req, res) => void res.json({ ok: true }));
app.use(requireUser);

const ALLOWED = /\.(pdf|txt|md)$/i;
const caller = (req: Request) => ({ userId: req.userId, token: req.token, sb: req.sb });

app.get('/docs', async (req, res) => void res.json(await listDocs(caller(req))));

// Server-sent events: pushes the list while anything is being processed, then ends. It reads the
// database, not process memory, so it works whichever instance is doing the processing.
app.get('/docs/events', async (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
  let open = true;
  res.on('close', () => (open = false));
  const until = Date.now() + 4 * 60_000; // below the serverless limit; the client reconnects
  let last = '';
  try {
    while (open && Date.now() < until) {
      const docs = await listDocs(caller(req));
      const json = JSON.stringify(docs);
      res.write(json === last ? ': ping\n\n' : `data: ${json}\n\n`);
      last = json;
      if (!docs.some((d) => d.status === 'uploading' || d.status === 'processing')) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
  } catch (e) {
    console.error('event stream failed', safeError(e)); // headers are sent: just end, the client retries
  }
  res.end();
});

// Step 1 of upload: register the doc and hand back a signed URL so the browser uploads
// straight to Storage (Vercel functions cap request bodies at 4.5 MB).
app.post('/docs', async (req, res) => {
  const body = z
    .object({ name: z.string().min(1).max(200), size: z.number().int().positive(), replaces: z.string().uuid().optional() })
    .parse(req.body);
  if (!ALLOWED.test(body.name)) return void res.status(400).json({ error: 'only .pdf, .txt, .md supported' });
  if (body.size > MAX_BYTES) return void res.status(400).json({ error: 'file too large (25 MB max)' });

  // Every upload is a new document. It only takes another's place when the user says so (`replaces`),
  // and then only once it is ready.
  const docs = await withUser(req.userId, (t) =>
    Document.findAll({ attributes: ['id', 'status', 'replaces'], transaction: t }),
  );
  if (body.replaces) {
    if (!docs.some((d) => d.id === body.replaces)) return void res.status(404).json({ error: 'the file to replace was not found' });
    if (docs.some((d) => d.replaces === body.replaces && d.status === 'processing')) {
      return void res.status(409).json({ error: 'A replacement for this file is already being processed.' });
    }
  }
  const id = randomUUID();
  // own folder per document; the original name stays in `documents.name`
  const path = `${req.userId}/${id}/${storedName(body.name)}`;
  // committed before the signed URL is issued: the storage insert policy requires this row to exist
  await withUser(req.userId, (t) => Document.create({ id, userId: req.userId, name: body.name, storagePath: path, replaces: body.replaces }, { transaction: t }));
  const signed = await req.sb.storage.from('docs').createSignedUploadUrl(path);
  if (signed.error) throw signed.error;
  log('upload registered', { doc: id, type: body.name.split('.').pop()!.toLowerCase(), bytes: body.size });
  res.json({ id, path, token: signed.data.token });
});

// Step 2: the bytes are in Storage. Claim the document, answer at once, and process in the background.
app.post('/docs/:id/ingest', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  // Atomic claim: only one request can move uploading -> processing (a double ingest gets 409).
  const claim = await withUser(req.userId, async (t) => {
    const [n] = await Document.update(
      { status: 'processing', updatedAt: new Date() },
      { where: { id, status: 'uploading' }, transaction: t },
    );
    return { claimed: n === 1, found: n === 1 || !!(await Document.findByPk(id, { attributes: ['id'], transaction: t })) };
  });
  if (!claim.found) return void res.status(404).json({ error: 'not found' });
  if (!claim.claimed) return void res.status(409).json({ error: 'already being processed or finished' });

  // waitUntil keeps a Vercel function alive after the response; elsewhere the promise just runs.
  waitUntil(processDocument(caller(req), id));
  res.status(202).json({ ok: true });
});

// A long file continues here, in a fresh invocation. Only the owner's token gets this far (RLS).
app.post('/docs/:id/continue', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  // Only a run that just handed over can be continued, and only once: repeated calls can't start parallel runs.
  const [claimed] = await withUser(req.userId, (t) =>
    Document.update({ resumes: 0, updatedAt: new Date() }, { where: { id, status: 'processing', resumes: -1 }, transaction: t }),
  );
  if (!claimed) return void res.status(409).json({ error: 'nothing to continue' });
  waitUntil(processDocument(caller(req), id));
  res.status(202).json({ ok: true });
});

// Preview: short-lived link to the caller's own file. RLS makes other users' ids a 404.
app.get('/docs/:id/url', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const doc = await withUser(req.userId, (t) => Document.findByPk(id, { attributes: ['storagePath'], transaction: t }));
  if (!doc) return void res.status(404).json({ error: 'not found' });
  const signed = await req.sb.storage.from('docs').createSignedUrl(doc.storagePath, 300);
  if (signed.error) return void res.status(404).json({ error: 'file not found' });
  log('preview link issued', { doc: id });
  res.json({ url: signed.data.signedUrl });
});

// Hard delete: Storage object first (a leftover file would be the worst failure), then rows.
app.delete('/docs/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const doc = await withUser(req.userId, (t) => Document.findByPk(id, { attributes: ['storagePath'], transaction: t }));
  if (!doc) return void res.status(404).json({ error: 'not found' });
  const rm = await req.sb.storage.from('docs').remove([doc.storagePath]);
  if (rm.error) throw rm.error;
  await withUser(req.userId, (t) => deleteDocument(id, t));
  log('document deleted', { doc: id });
  res.json({ ok: true });
});

app.get('/chat', async (req, res) => void res.json(await listHistory(req.userId)));

app.delete('/chat', async (req, res) => {
  const removed = await clearHistory(req.userId);
  log('history cleared', { conversations: removed });
  res.json({ ok: true });
});

// Retrieve -> refuse if weak -> LLM (grounded, JSON) -> verify every citation -> persist.
// "A wrong answer is worse than no answer": anything we can't back with a verbatim quote is refused.
app.post('/chat', async (req, res) => {
  const body = z
    .object({ question: z.string().trim().min(3).max(2000), conversationId: z.string().uuid().optional() })
    .parse(req.body);

  // With `Accept: text/event-stream` the caller also gets each real stage as it happens. The model's text
  // is never streamed: nothing is shown until its quotes have been checked.
  const live = req.headers.accept === 'text/event-stream';
  const send = (event: object) => {
    if (!live) return;
    if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform' });
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  /** The final answer or failure: an event if the stream has started, plain JSON otherwise. */
  const finish = (status: number, body: Record<string, unknown>) => {
    if (!res.headersSent) return void res.status(status).json(body);
    send({ type: status === 200 ? 'reply' : 'error', ...body });
    res.end();
  };

  send({ type: 'searching' });
  const started = Date.now();
  const hits = await retrieve(req.userId, req.token, body.question);
  const best = hits.reduce((m, h) => Math.max(m, h.sim), 0);
  log('chat retrieval', { hits: hits.length, bestSim: best.toFixed(3), minSim: MIN_SIM, ms: Date.now() - started });

  // Files can share a name: for those, say which upload an answer came from.
  const uploaded = await withUser(req.userId, (t) =>
    Document.findAll({ attributes: ['id', 'name', 'createdAt'], where: { status: 'ready' }, transaction: t }),
  );
  const uploadedAt = uploadLabel(uploaded);

  // the caller's own file names and page numbers (RLS-scoped), so they can see where we looked
  const pagesByDoc = new Map<string, { docName: string; pages: Set<number> }>();
  for (const h of hits) {
    const source = pagesByDoc.get(h.document_id) ?? { docName: h.doc_name, pages: new Set<number>() };
    pagesByDoc.set(h.document_id, { ...source, pages: source.pages.add(h.page) });
  }
  send({
    type: 'found',
    passages: hits.length,
    sources: [...pagesByDoc].map(([id, s]) => ({ docName: s.docName, uploadedAt: uploadedAt(id), pages: [...s.pages].sort((a, b) => a - b) })),
    closeEnough: best >= MIN_SIM,
  });

  let result: Verified;
  let failure = ''; // the model could not be reached: still saved, so the question is not lost
  if (!hits.length || best < MIN_SIM) {
    result = { answered: false, answer: NOT_FOUND }; // no model call: nothing relevant to ground on
  } else {
    const asked = Date.now();
    send({ type: 'reading' });
    try {
      const raw = await ask(buildUserMessage(hits, body.question));
      send({ type: 'checking' });
      result = verify(raw, hits);
      log('chat model', { model: env.LLM_MODEL, ms: Date.now() - asked });
    } catch (e) {
      if (!(e instanceof LlmError)) throw e;
      console.error('llm call failed', safeError(e));
      failure = 'The answer service was too slow or unavailable. Please ask again.';
      result = { answered: false, answer: failure };
    }
  }

  log('chat result', {
    outcome: result.answered ? 'answered' : result.answer === UNVERIFIED ? 'refused:unverified_citation' : best < MIN_SIM ? 'refused:weak_retrieval' : 'refused:model_found_nothing',
    citations: result.answered ? result.citations.length : 0,
  });

  // The browser may name a new conversation itself. RLS hides other users' rows, so reusing one of
  // their ids only fails on the primary key.
  const conversationId = await withUser(req.userId, async (t) => {
    const cid = body.conversationId ?? randomUUID();
    if (!(await Conversation.findByPk(cid, { attributes: ['id'], transaction: t }))) {
      await Conversation.create({ id: cid, userId: req.userId }, { transaction: t });
    }
    await Message.create({ id: randomUUID(), conversationId: cid, userId: req.userId, role: 'user', content: body.question }, { transaction: t });
    const mid = randomUUID();
    await Message.create({ id: mid, conversationId: cid, userId: req.userId, role: 'assistant', content: result.answer }, { transaction: t });
    if (result.answered) {
      await MessageCitation.bulkCreate(
        result.citations.map((c) => ({ messageId: mid, documentId: c.documentId, userId: req.userId, page: c.page, quote: c.quote })),
        { transaction: t },
      );
    }
    return cid;
  });
  if (failure) return finish(502, { error: failure });

  finish(200, {
    conversationId,
    answered: result.answered,
    answer: result.answer,
    citations: result.answered
      ? result.citations.map(({ documentId, docName, page, quote, lowConfidence }) => ({ documentId, docName, uploadedAt: uploadedAt(documentId), page, quote, lowConfidence }))
      : [],
    caution: result.answered ? result.caution : false,
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: 'bad request', issues: err.issues });
  console.error('unhandled', safeError(err));
  if (res.headersSent) return void res.end(`data: ${JSON.stringify({ type: 'error', error: 'internal error' })}\n\n`);
  res.status(500).json({ error: 'internal error' }); // never leak internals
});

export default app; // Vercel picks src/app.ts as the entry point
