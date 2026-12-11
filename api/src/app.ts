import cors from 'cors';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { chunkPages } from './chunk.js';
import { embed, toVector } from './embed.js';
import { env } from './env.js';
import { parseDocument, UserError } from './parse.js';

export const app = express();
app.use(cors({ origin: env.WEB_ORIGIN }));
app.use(express.json({ limit: '100kb' }));

app.get('/health', (_req, res) => void res.json({ ok: true }));
app.use(requireUser);

const ALLOWED = /\.(pdf|txt|md)$/i;
const MAX_BYTES = 25 * 1024 * 1024;

app.get('/docs', async (req, res) => {
  const { data, error } = await req.sb
    .from('documents')
    .select('id,name,status,error,created_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  res.json(data);
});

// Step 1 of upload: register the doc and hand back a signed URL so the browser uploads
// straight to Storage (Vercel functions cap request bodies at 4.5 MB).
app.post('/docs', async (req, res) => {
  const body = z.object({ name: z.string().min(1).max(200), size: z.number().int().positive() }).parse(req.body);
  if (!ALLOWED.test(body.name)) return void res.status(400).json({ error: 'only .pdf, .txt, .md supported' });
  if (body.size > MAX_BYTES) return void res.status(400).json({ error: 'file too large (25 MB max)' });

  const id = randomUUID();
  const path = `${req.userId}/${id}`; // no user-supplied name in the path
  const { error } = await req.sb.from('documents').insert({ id, name: body.name, storage_path: path });
  if (error) throw error;
  const signed = await req.sb.storage.from('docs').createSignedUploadUrl(path);
  if (signed.error) throw signed.error;
  res.json({ id, path, token: signed.data.token });
});

// Step 2: parse -> chunk -> embed -> insert -> swap out older versions of the same name.
// Runs inside the request (no worker on Vercel). A failure leaves any previous version untouched.
app.post('/docs/:id/ingest', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { data: doc, error: e0 } = await req.sb
    .from('documents').select('name,storage_path,status').eq('id', id).maybeSingle();
  if (e0) throw e0;
  if (!doc) return void res.status(404).json({ error: 'not found' });
  if (doc.status !== 'uploading') return void res.status(409).json({ error: `already ${doc.status}` });
  await req.sb.from('documents').update({ status: 'processing' }).eq('id', id);

  try {
    const file = await req.sb.storage.from('docs').download(doc.storage_path);
    if (file.error) throw new UserError('Upload not found. Please upload again.');
    if (file.data.size > MAX_BYTES) throw new UserError('File too large (25 MB max).'); // real size, not the declared one
    const chunks = chunkPages(await parseDocument(doc.name, new Uint8Array(await file.data.arrayBuffer())));
    if (!chunks.length) throw new UserError('No text could be extracted.');

    const vectors = await embed(req.token, chunks.map((c) => c.content));
    const rows = chunks.map((c, i) => ({
      document_id: id, page: c.page, idx: c.idx, kind: c.kind, low_confidence: c.lowConfidence,
      content: c.content, embedding: toVector(vectors[i]),
    }));
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await req.sb.from('chunks').insert(rows.slice(i, i + 100));
      if (error) throw error;
    }

    // One transaction in SQL: drop older versions of this name, mark this one ready.
    const swap = await req.sb.rpc('replace_old_versions', { new_id: id });
    if (swap.error) throw swap.error;
    const oldPaths = (swap.data ?? []) as string[];
    if (oldPaths.length) {
      const rm = await req.sb.storage.from('docs').remove(oldPaths);
      if (rm.error) console.error('old version files not removed', oldPaths, rm.error); // rows are gone; file is orphaned
    }
    res.json({ ok: true, chunks: chunks.length, replaced: oldPaths.length });
  } catch (e) {
    await req.sb.from('chunks').delete().eq('document_id', id); // no half-indexed doc
    const msg = e instanceof UserError ? e.message : 'Processing failed. Please try again.';
    if (!(e instanceof UserError)) console.error(e);
    await req.sb.from('documents').update({ status: 'failed', error: msg }).eq('id', id);
    res.status(422).json({ error: msg });
  }
});

// Hard delete: Storage object first (a leftover file would be the worst failure), then rows.
app.delete('/docs/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { data: doc, error: e1 } = await req.sb.from('documents').select('storage_path').eq('id', id).maybeSingle();
  if (e1) throw e1;
  if (!doc) return void res.status(404).json({ error: 'not found' });
  const rm = await req.sb.storage.from('docs').remove([doc.storage_path]);
  if (rm.error) throw rm.error;
  const { error: e2 } = await req.sb.rpc('delete_document', { doc_id: id });
  if (e2) throw e2;
  res.json({ ok: true });
});

// Retrieve -> refuse if weak -> Claude with citations -> validate citations. TODO.
app.post('/chat', (_req, res) => void res.status(501).json({ error: 'not implemented' }));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: 'bad request', issues: err.issues });
  console.error(err);
  res.status(500).json({ error: 'internal error' }); // never leak internals
});
