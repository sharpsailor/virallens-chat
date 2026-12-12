import { Op, type Transaction } from 'sequelize';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkPages } from './chunk.js';
import { withUser } from './db.js';
import { embed, toVector } from './embed.js';
import { log, safeError } from './log.js';
import { Chunk, Document, Message, MessageCitation } from './models.js';
import { parseDocument, UserError } from './parse.js';

export const MAX_BYTES = 25 * 1024 * 1024;
const STALE_MS = 10 * 60_000; // no progress for this long = the run died (crash, redeploy, function timeout)

type Caller = { userId: string; token: string; sb: SupabaseClient };

export const isStale = (d: Document) =>
  (d.status === 'uploading' || d.status === 'processing') && Date.now() - d.updatedAt!.getTime() > STALE_MS;

/** The caller's documents as shown to the UI; a run that stopped moving is reported as failed. */
export async function listDocs(userId: string) {
  const docs = await withUser(userId, (t) =>
    Document.findAll({
      attributes: ['id', 'name', 'status', 'progress', 'error', 'createdAt', 'updatedAt'],
      order: [['createdAt', 'DESC']],
      transaction: t,
    }),
  );
  return docs.map((d) => {
    const dead = isStale(d);
    return {
      id: d.id,
      name: d.name,
      status: dead ? ('failed' as const) : d.status!,
      progress: d.progress!,
      error: dead ? 'Interrupted. Upload the file again.' : d.error!,
    };
  });
}

/** Hard delete in DB: answers that cited the doc go too (their text contains its content); chunks cascade. */
export async function deleteDocument(id: string, transaction: Transaction) {
  const cites = await MessageCitation.findAll({ where: { documentId: id }, attributes: ['messageId'], transaction });
  await Message.destroy({ where: { id: cites.map((c) => c.messageId) }, transaction });
  await Document.destroy({ where: { id }, transaction });
}

/**
 * parse -> chunk -> embed -> insert -> swap out older versions of the same name. Runs after the HTTP
 * response, so it finishes even if the user closes the tab. Never throws: the outcome is in the row.
 * Chunks + swap commit atomically, so a failure leaves any previous version untouched.
 */
export async function processDocument({ userId, token, sb }: Caller, id: string) {
  // `stage` says where a failed run stopped.
  let stage = 'download';
  let since = Date.now();
  const done = (next: string, fields: Record<string, number> = {}) => {
    log('ingest step', { doc: id, step: stage, ms: Date.now() - since, ...fields });
    stage = next;
    since = Date.now();
  };
  const update = (values: Partial<{ status: 'ready' | 'failed'; progress: number; error: string }>, transaction?: Transaction) => {
    const run = (t: Transaction) => Document.update({ ...values, updatedAt: new Date() }, { where: { id }, transaction: t });
    return transaction ? run(transaction) : withUser(userId, run);
  };
  let written = 0;
  let writing: Promise<unknown> = Promise.resolve();
  const progress = (pct: number) => {
    if (pct - written < 5) return; // not worth a transaction
    written = pct;
    writing = writing.then(() => update({ progress: pct })).catch((e) => log('progress not saved', { doc: id, error: safeError(e) }));
  };

  try {
    const doc = await withUser(userId, (t) =>
      Document.findByPk(id, { attributes: ['name', 'storagePath', 'createdAt'], transaction: t }),
    );
    if (!doc) return;
    const file = await sb.storage.from('docs').download(doc.storagePath);
    if (file.error) throw new UserError('Upload not found. Please upload again.');
    if (file.data.size > MAX_BYTES) throw new UserError('File too large (25 MB max).'); // real size, not the declared one
    done('parse', { bytes: file.data.size });

    const pages = await parseDocument(doc.name, new Uint8Array(await file.data.arrayBuffer()));
    const chunks = chunkPages(pages);
    if (!chunks.length) throw new UserError('No text could be extracted.');
    progress(5);
    done('embed', {
      pages: pages.length,
      chunks: chunks.length,
      tableChunks: chunks.filter((c) => c.kind === 'table').length,
      lowConfidence: chunks.filter((c) => c.lowConfidence).length,
    });

    const vectors = await embed(token, chunks.map((c) => c.content), (n) => progress(5 + Math.round((85 * n) / chunks.length)));
    await writing;
    done('save', { vectors: vectors.length });

    const oldPaths = await withUser(userId, async (t) => {
      for (let i = 0; i < chunks.length; i += 100) {
        await Chunk.bulkCreate(
          chunks.slice(i, i + 100).map((c, j) => ({
            documentId: id, userId, page: c.page, idx: c.idx, kind: c.kind,
            lowConfidence: c.lowConfidence, content: c.content, embedding: toVector(vectors[i + j]),
          })),
          // returning: false, or Postgres sends every row (text and vector) back to us
          { transaction: t, returning: false },
        );
      }
      const older = await Document.findAll({
        where: { userId, name: doc.name, id: { [Op.ne]: id }, createdAt: { [Op.lt]: doc.createdAt } },
        attributes: ['id', 'storagePath'],
        transaction: t,
      });
      for (const o of older) await deleteDocument(o.id, t);
      await update({ status: 'ready', progress: 100 }, t);
      return older.map((o) => o.storagePath);
    });

    if (oldPaths.length) {
      const rm = await sb.storage.from('docs').remove(oldPaths);
      if (rm.error) console.error('old version files not removed', oldPaths, rm.error.message); // rows are gone; file is orphaned
    }
    done('finished', { replaced: oldPaths.length });
  } catch (e) {
    log('ingest failed', { doc: id, step: stage, ms: Date.now() - since });
    console.error(e instanceof UserError ? `ingest rejected: ${e.message}` : safeError(e));
    await writing;
    const error = e instanceof UserError ? e.message : 'Processing failed. Please try again.';
    await update({ status: 'failed', error }).catch((x) => console.error('status not saved', id, safeError(x)));
  }
}
