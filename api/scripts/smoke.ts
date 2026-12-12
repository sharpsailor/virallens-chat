// End-to-end check against a running API + Supabase (local stack by default):
//   npm run smoke      (needs `supabase start`, `supabase functions serve embed`, and `npm run dev`)
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { withUser } from '../src/db.js';
import { Conversation } from '../src/models.js';

const API = process.env.API_URL ?? 'http://localhost:4000';
const SUPA = process.env.SUPABASE_URL!;
const ANON = process.env.SUPABASE_ANON_KEY!;

type Doc = { id: string; name: string; status: string };

// Hosted Supabase rejects throwaway email domains and may require email confirmation, so for a hosted
// project create two confirmed users in the dashboard and set SMOKE_A_EMAIL/SMOKE_A_PASSWORD (and _B_).
// Without them (local stack) we sign up fresh users.
async function signup(label: string) {
  const sb = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const key = `SMOKE_${label.toUpperCase()}`;
  const email = process.env[`${key}_EMAIL`];
  const { data, error } = email
    ? await sb.auth.signInWithPassword({ email, password: process.env[`${key}_PASSWORD`]! })
    : await sb.auth.signUp({ email: `${label}-${Date.now()}@smoke.test`, password: 'password-1234' });
  assert.ok(data.session, `auth failed for ${label}: ${error?.message}`);
  return { sb, token: data.session.access_token, id: data.user!.id };
}

const call = (token: string, path: string, init: RequestInit = {}) =>
  fetch(API + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });

/** Uploads never overwrite, so the run removes what it added, pass or fail. */
const created: { token: string; id: string }[] = [];
const conversations: { userId: string; id: string }[] = [];
const cleanup = async () => {
  await Promise.all(created.map((d) => call(d.token, `/docs/${d.id}`, { method: 'DELETE' })));
  for (const c of conversations) await withUser(c.userId, (t) => Conversation.destroy({ where: { id: c.id }, transaction: t }));
};
process.setUncaughtExceptionCaptureCallback(async (e) => {
  console.error(e);
  await cleanup();
  process.exit(1);
});

async function upload(u: Awaited<ReturnType<typeof signup>>, name: string, bytes: Uint8Array, replaces?: string) {
  const r = await call(u.token, '/docs', { method: 'POST', body: JSON.stringify({ name, size: bytes.length, replaces }) });
  assert.equal(r.status, 200, `register ${name}: ${await r.clone().text()}`);
  const { id, path, token } = (await r.json()) as { id: string; path: string; token: string };
  created.push({ token: u.token, id });
  const up = await u.sb.storage.from('docs').uploadToSignedUrl(
    path,
    token,
    new Blob([bytes], { type: name.endsWith('.pdf') ? 'application/pdf' : 'text/plain' }),
  );
  assert.ok(!up.error, `storage upload: ${up.error?.message}`);
  const ing = await call(u.token, `/docs/${id}/ingest`, { method: 'POST' });
  assert.equal(ing.status, 202, `ingest ${name}: ${await ing.clone().text()}`);
  // processing happens after the response: follow the event stream until it ends
  await (await call(u.token, '/docs/events')).text();
  const doc = (await list(u.token)).find((d) => d.id === id)!;
  assert.equal(doc.status, 'ready', `${name}: ${JSON.stringify(doc)}`);
  return { id, path };
}

const list = async (token: string) => (await (await call(token, '/docs')).json()) as Doc[];
const text = (s: string) => new TextEncoder().encode(s);

/** Minimal one-page PDF with words placed at exact coordinates (so we can test table detection). */
function pdf(words: { t: string; x: number; y: number }[]): Uint8Array {
  const content = 'BT /F1 10 Tf\n' + words.map((w) => `1 0 0 1 ${w.x} ${w.y} Tm (${w.t}) Tj`).join('\n') + '\nET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return text(out);
}

const history = async (token: string) =>
  (await (await call(token, '/chat')).json()) as { question: string; reply: { citations: unknown[] } }[];

let n = 0;
const ok = (msg: string) => console.log(`  ok ${++n}  ${msg}`);

for (let i = 0; i < 60; i++) {
  if ((await fetch(`${API}/health`).catch(() => null))?.ok) break;
  if (i === 59) throw new Error(`API not reachable at ${API}`);
  await new Promise((r) => setTimeout(r, 1000));
}

const a = await signup('a');
const b = await signup('b');

// 1. upload + ingest a text file and a PDF with a table
let r = await upload(a, 'notes.txt', text('The warranty period for the X200 is 24 months from the date of purchase.\n\nReturns are accepted within 30 days.'));
let notesV1 = r.id;
ok('txt ingested in the background');

r = await upload(a, 'prices.pdf', pdf([
  { t: 'Price list for the current quarter, effective January first.', x: 50, y: 700 },
  { t: 'Item', x: 50, y: 650 }, { t: 'Qty', x: 250, y: 650 }, { t: 'Price', x: 400, y: 650 },
  { t: 'Bolt', x: 50, y: 635 }, { t: '10', x: 250, y: 635 }, { t: '1.50', x: 400, y: 635 },
  { t: 'Nut', x: 50, y: 620 }, { t: '20', x: 250, y: 620 }, { t: '0.75', x: 400, y: 620 },
]));
ok('pdf ingested in the background');
// only look at this test's own files: the account may hold others
assert.deepEqual((await list(a.token)).filter((d) => created.some((c) => c.id === d.id)).map((d) => d.status), ['ready', 'ready']);
ok('alice sees 2 ready documents');

// 2. isolation: bob sees nothing and cannot touch alice's documents
assert.deepEqual(await list(b.token), []);
assert.equal((await call(b.token, `/docs/${notesV1}`, { method: 'DELETE' })).status, 404);
assert.equal((await call(b.token, `/docs/${notesV1}/ingest`, { method: 'POST' })).status, 404);
assert.equal((await call(b.token, `/docs/${notesV1}/url`)).status, 404);
const preview = (await (await call(a.token, `/docs/${notesV1}/url`)).json()) as { url: string };
assert.equal((await fetch(preview.url)).status, 200);
ok("bob sees none of alice's docs; preview, delete and ingest on them return 404");

// chat: retrieval scoping and refusal (no model needed), grounded answers only if a key is set
const chat = async (u: typeof a, question: string) => {
  const res = await call(u.token, '/chat', { method: 'POST', body: JSON.stringify({ question }) });
  const body = (await res.json()) as { conversationId?: string; answered?: boolean; citations?: { docName: string }[] };
  if (body.conversationId) conversations.push({ userId: u.id, id: body.conversationId });
  return { status: res.status, body };
};
const q = 'How long is the warranty period for the X200?';
let c = await chat(b, q);
assert.equal(c.status, 200);
assert.equal(c.body.answered, false);
assert.deepEqual(c.body.citations, []);
ok("bob asking about alice's document gets a refusal and no citations");
c = await chat(a, 'What is the capital of France?');
assert.equal(c.body.answered, false);
ok('off-topic question is refused');
if (process.env.LLM_API_KEY) {
  const asked = `${q} (run ${Date.now()})`;
  c = await chat(a, asked);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.ok(c.body.answered && c.body.citations?.some((x) => x.docName === 'notes.txt'), JSON.stringify(c.body));
  ok('grounded answer cites notes.txt');
  const turn = async (token: string) => (await history(token)).find((t) => t.question === asked);
  assert.equal((await turn(a.token))?.reply.citations.length! > 0, true);
  assert.equal(await turn(b.token), undefined);
  ok('history keeps the answer for its owner only');
  // deleting what it quoted removes question and answer
  const cited = (await list(a.token)).filter((d) => d.name === 'notes.txt' && created.some((x) => x.id === d.id));
  for (const d of cited) await call(a.token, `/docs/${d.id}`, { method: 'DELETE' });
  assert.equal(await turn(a.token), undefined);
  ok('deleting the document removed the question and answer from history');
  r = await upload(a, 'notes.txt', text('The warranty period for the X200 is 24 months from the date of purchase.'));
  notesV1 = r.id;
} else {
  // 502 = retrieval found a relevant passage and got as far as the (unconfigured) model
  assert.equal((await chat(a, q)).status, 502);
  ok("alice's on-topic question passes the relevance gate (grounded answer skipped: no LLM_API_KEY)");
}

// 3. the same name again is a second file; only an explicit replace removes one
const copy = await upload(a, 'notes.txt', text('The warranty period for the X200 is 24 months, printed on the box.'));
const both = (await list(a.token)).filter((d) => d.name === 'notes.txt').map((d) => d.id);
assert.ok(both.includes(notesV1) && both.includes(copy.id), 'both uploads should be listed');
ok('uploading the same name again keeps both files');

r = await upload(a, 'notes.txt', text('The warranty period for the X200 is now 36 months from purchase.'), notesV1);
const docs = await list(a.token);
assert.ok(!docs.some((d) => d.id === notesV1), 'replaced file still listed');
assert.ok(docs.some((d) => d.id === copy.id) && docs.some((d) => d.id === r.id), 'other files should stay');
const oldFiles = await a.sb.storage.from('docs').list(`${a.id}/${notesV1}`);
assert.deepEqual(oldFiles.data, [], 'replaced file still in storage');
ok('replace removed the chosen file (row and stored file) and nothing else');
assert.equal((await call(a.token, `/docs/${copy.id}`, { method: 'DELETE' })).status, 200);

// 4. hard delete removes the row and the stored file
const del = docs.find((d) => d.name === 'prices.pdf' && created.some((c) => c.id === d.id))!;
assert.equal((await call(a.token, `/docs/${del.id}`, { method: 'DELETE' })).status, 200);
assert.ok(!(await list(a.token)).some((d) => d.id === del.id));
const left = await a.sb.storage.from('docs').list(`${a.id}/${del.id}`);
assert.deepEqual(left.data, [], 'deleted file still in storage');
ok('delete removed the row and the stored file');

// 5. a replacement must name one of the caller's own files
const steal = await call(b.token, '/docs', { method: 'POST', body: JSON.stringify({ name: 'x.txt', size: 5, replaces: r.id }) });
assert.equal(steal.status, 404);
ok("bob cannot replace alice's file");

// 6. input and auth guards
assert.equal((await call(a.token, '/docs', { method: 'POST', body: JSON.stringify({ name: 'x.exe', size: 5 }) })).status, 400);
assert.equal((await fetch(`${API}/docs`)).status, 401);
const emb = await fetch(`${SUPA}/functions/v1/embed`, { method: 'POST', headers: { authorization: `Bearer ${ANON}`, 'content-type': 'application/json' }, body: JSON.stringify({ inputs: ['hi'] }) });
assert.equal(emb.status, 401, 'embed must reject the public anon key');
ok('bad extension 400, no token 401, embed rejects the anon key');

assert.ok((await history(b.token)).length > 0);
assert.equal((await call(b.token, '/chat', { method: 'DELETE' })).status, 200);
assert.deepEqual(await history(b.token), []);
ok('clear history empties it');

await cleanup();
console.log(`\nall ${n} checks passed`);
process.exit(0); // the database pool would otherwise keep the process alive
