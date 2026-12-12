import cors from 'cors';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Op, type Transaction } from 'sequelize';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { buildUserMessage, MIN_SIM, NOT_FOUND, UNVERIFIED, verify, type Verified } from './answer.js';
import { chunkPages } from './chunk.js';
import { withUser } from './db.js';
import { embed, toVector } from './embed.js';
import { env } from './env.js';
import { Chunk, Conversation, Document, Message, MessageCitation } from './models.js';
import { ask, LlmError } from './llm.js';
import { log, safeError } from './log.js';
import { parseDocument, UserError } from './parse.js';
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
const MAX_BYTES = 25 * 1024 * 1024;

app.get('/docs', async (req, res) => {
  const docs = await withUser(req.userId, (t) =>
    Document.findAll({ attributes: ['id', 'name', 'status', 'error', 'createdAt'], order: [['createdAt', 'DESC']], transaction: t }),
  );
  res.json(docs);
});

// Step 1 of upload: register the doc and hand back a signed URL so the browser uploads
// straight to Storage (Vercel functions cap request bodies at 4.5 MB).
app.post('/docs', async (req, res) => {
  const body = z.object({ name: z.string().min(1).max(200), size: z.number().int().positive() }).parse(req.body);
  if (!ALLOWED.test(body.name)) return void res.status(400).json({ error: 'only .pdf, .txt, .md supported' });
  if (body.size > MAX_BYTES) return void res.status(400).json({ error: 'file too large (25 MB max)' });

  const id = randomUUID();
  const path = `${req.userId}/${id}`; // no user-supplied name in the path
  // committed before the signed URL is issued: the storage insert policy requires this row to exist
  await withUser(req.userId, (t) => Document.create({ id, userId: req.userId, name: body.name, storagePath: path }, { transaction: t }));
  const signed = await req.sb.storage.from('docs').createSignedUploadUrl(path);
  if (signed.error) throw signed.error;
  log('upload registered', { doc: id, type: body.name.split('.').pop()!.toLowerCase(), bytes: body.size });
  res.json({ id, path, token: signed.data.token });
});

/** Hard delete in DB: answers that cited the doc go too (their text contains its content); chunks cascade. */
async function deleteDocument(id: string, transaction: Transaction) {
  const cites = await MessageCitation.findAll({ where: { documentId: id }, attributes: ['messageId'], transaction });
  await Message.destroy({ where: { id: cites.map((c) => c.messageId) }, transaction });
  await Document.destroy({ where: { id }, transaction });
}

// Step 2: parse -> chunk -> embed -> insert -> swap out older versions of the same name.
// Runs inside the request (no worker on Vercel). Chunks + swap commit atomically, so a failure
// leaves any previous version untouched and no half-indexed document.
app.post('/docs/:id/ingest', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  // Atomic claim: only one request can move uploading -> processing (a double ingest gets 409).
  const claim = await withUser(req.userId, async (t) => {
    const [n] = await Document.update({ status: 'processing' }, { where: { id, status: 'uploading' }, transaction: t });
    const d = await Document.findByPk(id, { attributes: ['name', 'storagePath', 'status'], transaction: t });
    return { claimed: n === 1, doc: d };
  });
  if (!claim.doc) return void res.status(404).json({ error: 'not found' });
  if (!claim.claimed) return void res.status(409).json({ error: 'already being processed or finished' });
  const doc = claim.doc;

  // `stage` says where a failed ingest stopped.
  let stage = 'download';
  let since = Date.now();
  const done = (next: string, fields: Record<string, number> = {}) => {
    log('ingest step', { doc: id, step: stage, ms: Date.now() - since, ...fields });
    stage = next;
    since = Date.now();
  };
  try {
    const file = await req.sb.storage.from('docs').download(doc.storagePath);
    if (file.error) throw new UserError('Upload not found. Please upload again.');
    if (file.data.size > MAX_BYTES) throw new UserError('File too large (25 MB max).'); // real size, not the declared one
    done('parse', { bytes: file.data.size });
    const pages = await parseDocument(doc.name, new Uint8Array(await file.data.arrayBuffer()));
    const chunks = chunkPages(pages);
    if (!chunks.length) throw new UserError('No text could be extracted.');
    done('embed', {
      pages: pages.length,
      chunks: chunks.length,
      tableChunks: chunks.filter((c) => c.kind === 'table').length,
      lowConfidence: chunks.filter((c) => c.lowConfidence).length,
    });
    const vectors = await embed(req.token, chunks.map((c) => c.content)); // slow: outside any transaction
    done('save', { vectors: vectors.length });

    const oldPaths = await withUser(req.userId, async (t) => {
      for (let i = 0; i < chunks.length; i += 100) {
        await Chunk.bulkCreate(
          chunks.slice(i, i + 100).map((c, j) => ({
            documentId: id, userId: req.userId, page: c.page, idx: c.idx, kind: c.kind,
            lowConfidence: c.lowConfidence, content: c.content, embedding: toVector(vectors[i + j]),
          })),
          // returning: false, or Postgres sends every row (text and vector) back to us
          { transaction: t, returning: false },
        );
      }
      const older = await Document.findAll({
        where: { userId: req.userId, name: doc.name, id: { [Op.ne]: id } },
        attributes: ['id', 'storagePath'], transaction: t,
      });
      for (const o of older) await deleteDocument(o.id, t);
      await Document.update({ status: 'ready' }, { where: { id }, transaction: t });
      return older.map((o) => o.storagePath);
    });

    if (oldPaths.length) {
      const rm = await req.sb.storage.from('docs').remove(oldPaths);
      if (rm.error) console.error('old version files not removed', oldPaths, rm.error.message); // rows are gone; file is orphaned
    }
    done('finished', { replaced: oldPaths.length });
    res.json({ ok: true, chunks: chunks.length, replaced: oldPaths.length });
  } catch (e) {
    const msg = e instanceof UserError ? e.message : 'Processing failed. Please try again.';
    log('ingest failed', { doc: id, step: stage, ms: Date.now() - since });
    console.error(e instanceof UserError ? `ingest rejected: ${e.message}` : safeError(e));
    await withUser(req.userId, (t) => Document.update({ status: 'failed', error: msg }, { where: { id }, transaction: t }));
    res.status(422).json({ error: msg });
  }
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

// Retrieve -> refuse if weak -> LLM (grounded, JSON) -> verify every citation -> persist.
// "A wrong answer is worse than no answer": anything we can't back with a verbatim quote is refused.
app.post('/chat', async (req, res) => {
  const body = z
    .object({ question: z.string().trim().min(3).max(2000), conversationId: z.string().uuid().optional() })
    .parse(req.body);

  const started = Date.now();
  const hits = await retrieve(req.userId, req.token, body.question);
  const best = hits.reduce((m, h) => Math.max(m, h.sim), 0);
  log('chat retrieval', { hits: hits.length, bestSim: best.toFixed(3), minSim: MIN_SIM, ms: Date.now() - started });

  let result: Verified;
  if (!hits.length || best < MIN_SIM) {
    result = { answered: false, answer: NOT_FOUND }; // no model call: nothing relevant to ground on
  } else {
    const asked = Date.now();
    try {
      result = verify(await ask(buildUserMessage(hits, body.question)), hits);
      log('chat model', { model: env.LLM_MODEL, ms: Date.now() - asked });
    } catch (e) {
      if (!(e instanceof LlmError)) throw e;
      console.error('llm call failed', safeError(e));
      return void res.status(502).json({ error: 'The answer service is unavailable. Please try again.' });
    }
  }

  log('chat result', {
    outcome: result.answered ? 'answered' : result.answer === UNVERIFIED ? 'refused:unverified_citation' : best < MIN_SIM ? 'refused:weak_retrieval' : 'refused:model_found_nothing',
    citations: result.answered ? result.citations.length : 0,
  });

  const conversationId = await withUser(req.userId, async (t) => {
    let cid = body.conversationId;
    if (cid) {
      if (!(await Conversation.findByPk(cid, { attributes: ['id'], transaction: t }))) return null;
    } else {
      cid = randomUUID();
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
  if (!conversationId) return void res.status(404).json({ error: 'conversation not found' });

  res.json({
    conversationId,
    answered: result.answered,
    answer: result.answer,
    citations: result.answered ? result.citations.map(({ docName, page, quote, lowConfidence }) => ({ docName, page, quote, lowConfidence })) : [],
    caution: result.answered ? result.caution : false,
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: 'bad request', issues: err.issues });
  console.error('unhandled', safeError(err));
  res.status(500).json({ error: 'internal error' }); // never leak internals
});
