import { waitUntil } from '@vercel/functions';
import { Op, type Transaction } from 'sequelize';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkPages, type Chunk as Piece } from './chunk.js';
import { withUser } from './db.js';
import { embed, toVector } from './embed.js';
import { env } from './env.js';
import { turnKey } from './history.js';
import { log, safeError } from './log.js';
import { Chunk, Document, Message, MessageCitation } from './models.js';
import { openDocument, UserError } from './parse.js';

export const MAX_BYTES = 25 * 1024 * 1024;
const PAGES_PER_BATCH = 10;
const CHUNKS_PER_SAVE = 50;
const MAX_CHUNKS = 6000; // about 10 million characters: database space is shared by everyone
const MAX_OCR_PAGES = 300;
const MAX_RESUMES = 3; // restarts without any progress before giving up
const STALLED_MS = 3 * 60_000; // no progress for this long = the run probably died: start another
const STALE_MS = 10 * 60_000; // and this long with no hope of that = failed

type Caller = { userId: string; token: string; sb: SupabaseClient };

const idle = (d: Document) => Date.now() - d.updatedAt!.getTime();

/**
 * The caller's documents as shown to the UI. Looking at them also restarts a run that died
 * (crash, redeploy, timeout): it continues from the last saved chunk.
 */
export async function listDocs(caller: Caller) {
  const docs = await withUser(caller.userId, (t) =>
    Document.findAll({
      attributes: ['id', 'name', 'status', 'progress', 'error', 'replaces', 'resumes', 'createdAt', 'updatedAt'],
      order: [['createdAt', 'DESC']],
      transaction: t,
    }),
  );
  for (const d of docs) {
    if (d.status !== 'processing' || idle(d) < STALLED_MS || d.resumes! >= MAX_RESUMES) continue;
    // only the request that moves updated_at gets to restart it
    const [claimed] = await withUser(caller.userId, (t) =>
      Document.update(
        { resumes: d.resumes! + 1, updatedAt: new Date() },
        { where: { id: d.id, status: 'processing', updatedAt: d.updatedAt }, transaction: t },
      ),
    );
    if (claimed) {
      log('ingest resumed', { doc: d.id, attempt: d.resumes! + 1 });
      d.updatedAt = new Date();
      waitUntil(processDocument(caller, d.id));
    }
  }
  return docs.map((d) => {
    const dead = (d.status === 'uploading' || d.status === 'processing') && idle(d) > STALE_MS;
    return {
      id: d.id,
      name: d.name,
      status: dead ? ('failed' as const) : d.status!,
      progress: d.progress!,
      error: dead ? 'Interrupted. Upload the file again.' : d.error!,
      replaces: d.replaces!,
      uploadedAt: d.createdAt!,
    };
  });
}

/**
 * Hard delete in DB: answers that cited the doc go too (their text contains its content), with the
 * questions that led to them; chunks cascade.
 */
export async function deleteDocument(id: string, transaction: Transaction) {
  const cites = await MessageCitation.findAll({ where: { documentId: id }, attributes: ['messageId'], transaction });
  const cited = await Message.findAll({ where: { id: cites.map((c) => c.messageId) }, transaction });
  const turns = new Set(cited.map(turnKey));
  const nearby = await Message.findAll({
    attributes: ['id', 'conversationId', 'createdAt'],
    where: { conversationId: cited.map((m) => m.conversationId) },
    transaction,
  });
  await Message.destroy({ where: { id: nearby.filter((m) => turns.has(turnKey(m))).map((m) => m.id) }, transaction });
  await Document.destroy({ where: { id }, transaction });
}

/** A new run (a new function invocation) picks up where this one stopped. */
async function continueLater({ userId, token }: Caller, id: string) {
  // resumes = -1 marks "waiting for the next run": /continue can claim it exactly once
  await withUser(userId, (t) =>
    Document.update({ resumes: -1, updatedAt: new Date() }, { where: { id, status: 'processing' }, transaction: t }),
  );
  const res = await fetch(`${env.API_URL}/docs/${id}/continue`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) log('could not start the next run', { doc: id, status: res.status }); // listDocs restarts it later
}

/**
 * parse -> chunk -> embed -> save, a batch of pages at a time. Chunks are saved as they go but are not
 * searchable until the document is `ready`, which happens in one transaction together with removing the
 * document it replaces. Runs after the HTTP response. Never throws: the outcome is in the row.
 */
export async function processDocument(caller: Caller, id: string) {
  const { userId, token, sb } = caller;
  const started = Date.now();
  try {
    const doc = await withUser(userId, (t) =>
      Document.findByPk(id, { attributes: ['name', 'storagePath', 'status', 'nextPage', 'ocrPages', 'replaces'], transaction: t }),
    );
    if (doc?.status !== 'processing') return;

    const file = await sb.storage.from('docs').download(doc.storagePath);
    if (file.error) throw new UserError('Upload not found. Please upload again.');
    if (file.data.size > MAX_BYTES) throw new UserError('File too large (25 MB max).'); // real size, not the declared one
    const source = await openDocument(doc.name, new Uint8Array(await file.data.arrayBuffer()));
    log('ingest run', { doc: id, bytes: file.data.size, pages: source.pageCount, fromPage: doc.nextPage! });

    let next = doc.nextPage!;
    let ocrPages = doc.ocrPages!;
    while (next <= source.pageCount) {
      if (next > doc.nextPage! && Date.now() - started > env.RUN_BUDGET_SECONDS * 1000) {
        log('ingest continues in a new run', { doc: id, nextPage: next });
        return await continueLater(caller, id);
      }
      const batchStarted = Date.now();
      const to = Math.min(next + PAGES_PER_BATCH - 1, source.pageCount);
      const { pages, ocr } = await source.read(next, to);
      ocrPages += ocr;
      if (ocrPages > MAX_OCR_PAGES) throw new UserError(`Too many scanned pages (${MAX_OCR_PAGES} max).`);
      const chunks = chunkPages(pages);

      // Chunking is deterministic, so what is already in the table says where to carry on.
      const [before, inBatch] = await withUser(userId, async (t) => [
        await Chunk.count({ where: { documentId: id, page: { [Op.lt]: next } }, transaction: t }),
        await Chunk.count({ where: { documentId: id, page: { [Op.gte]: next } }, transaction: t }),
      ]);
      if (before + chunks.length > MAX_CHUNKS) throw new UserError('Document is too large (about 10 million characters max).');

      for (let i = inBatch; i < chunks.length; i += CHUNKS_PER_SAVE) {
        const part = chunks.slice(i, i + CHUNKS_PER_SAVE);
        const vectors = await embed(token, part.map((c) => c.content)); // slow: outside any transaction
        const done = next - 1 + ((to - next + 1) * (i + part.length)) / chunks.length;
        const saved = await save(userId, id, next, before + i, part, vectors, Math.floor((99 * done) / source.pageCount));
        if (!saved) return; // deleted, or another run has taken over
      }

      await withUser(userId, (t) =>
        Document.update(
          { nextPage: to + 1, ocrPages, resumes: 0, progress: Math.floor((99 * to) / source.pageCount), updatedAt: new Date() },
          { where: { id, status: 'processing', nextPage: next }, transaction: t },
        ),
      );
      log('ingest batch', { doc: id, pages: `${next}-${to}`, chunks: chunks.length, ocrPages: ocr, ms: Date.now() - batchStarted });
      next = to + 1;
    }

    // Everything is in: make it searchable and remove what it replaces, atomically.
    const oldPath = await withUser(userId, async (t) => {
      if (!(await Chunk.count({ where: { documentId: id }, transaction: t }))) throw new UserError('No readable text found.');
      const old = doc.replaces
        ? await Document.findByPk(doc.replaces, { attributes: ['storagePath'], transaction: t })
        : null;
      if (old) await deleteDocument(doc.replaces!, t);
      await Document.update({ status: 'ready', progress: 100, updatedAt: new Date() }, { where: { id }, transaction: t });
      return old?.storagePath;
    });
    if (oldPath) {
      const rm = await sb.storage.from('docs').remove([oldPath]);
      if (rm.error) console.error('replaced file not removed', oldPath, rm.error.message); // rows are gone; file is orphaned
    }
    log('ingest finished', { doc: id, replaced: !!oldPath, ms: Date.now() - started });
  } catch (e) {
    log('ingest failed', { doc: id, ms: Date.now() - started });
    console.error(e instanceof UserError ? `ingest rejected: ${e.message}` : safeError(e));
    // An expired sign-in is not the document's fault: leave it, and the next visit resumes it.
    if (e instanceof Error && e.message === 'embed failed: 401') return;
    const error = e instanceof UserError ? e.message : 'Processing failed. Please try again.';
    await withUser(userId, async (t) => {
      await Chunk.destroy({ where: { documentId: id }, transaction: t }); // nothing half-indexed is kept
      await Document.update({ status: 'failed', error, updatedAt: new Date() }, { where: { id }, transaction: t });
    }).catch((x) => console.error('status not saved', id, safeError(x)));
  }
}

/** Saves one group of chunks, unless the document is gone or another run got there first. */
function save(userId: string, id: string, page: number, offset: number, part: Piece[], vectors: number[][], progress: number) {
  return withUser(userId, async (t) => {
    // the row lock makes the check and the insert one step
    const doc = await Document.findByPk(id, { attributes: ['status', 'nextPage'], lock: true, transaction: t });
    if (doc?.status !== 'processing' || doc.nextPage !== page) return false;
    if ((await Chunk.count({ where: { documentId: id }, transaction: t })) !== offset) return false;
    await Chunk.bulkCreate(
      part.map((c, j) => ({
        documentId: id, userId, page: c.page, idx: offset + j, kind: c.kind,
        lowConfidence: c.lowConfidence, content: c.content, embedding: toVector(vectors[j]),
      })),
      // returning: false, or Postgres sends every row (text and vector) back to us
      { transaction: t, returning: false },
    );
    await Document.update({ progress, resumes: 0, updatedAt: new Date() }, { where: { id }, transaction: t });
    return true;
  });
}
