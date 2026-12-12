import assert from 'node:assert/strict';
import { test } from 'node:test';

Object.assign(process.env, {
  SUPABASE_URL: 'http://localhost:1', SUPABASE_ANON_KEY: 'x', WEB_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
});

test('embeds any number of chunks in order, splitting batches the function cannot handle', async () => {
  const { embed } = await import('./embed.js');
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const { inputs } = JSON.parse(init.body as string) as { inputs: string[] };
    if (inputs.length > 1) return Response.json({ code: 'WORKER_RESOURCE_LIMIT' }, { status: 546 });
    return Response.json({ embeddings: inputs.map((t) => [Number(t)]) });
  }) as typeof fetch;
  try {
    const inputs = Array.from({ length: 41 }, (_, i) => String(i));
    assert.deepEqual(await embed('t', inputs), inputs.map((t) => [Number(t)]));
  } finally {
    globalThis.fetch = real;
  }
});
