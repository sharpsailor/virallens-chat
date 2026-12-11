import cors from 'cors';
import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { env } from './env.js';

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

// Step 2: parse -> chunk -> embed -> insert -> replace_old_versions(). TODO (next milestone).
app.post('/docs/:id/ingest', (_req, res) => void res.status(501).json({ error: 'not implemented' }));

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
