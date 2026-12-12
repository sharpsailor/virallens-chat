import assert from 'node:assert/strict';
import { test } from 'node:test';

// env.ts validates at import time, so provide dummy values first
Object.assign(process.env, {
  SUPABASE_URL: 'http://localhost:1', SUPABASE_ANON_KEY: 'x', WEB_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  LLM_API_KEY: 'first', LLM_FALLBACK_API_KEY: 'second',
});

test('accepts fenced JSON and rejects anything that is not the expected shape', async () => {
  const { parseAnswer } = await import('./llm.js');
  const good = { answerable: true, answer: 'a', citations: [{ source: 'S1', quote: 'q' }] };
  assert.deepEqual(parseAnswer('```json\n' + JSON.stringify(good) + '\n```'), good);
  for (const bad of ['no json here', '{"answer":"a"}', '{broken', undefined]) assert.equal(parseAnswer(bad), null);
});

test('a reply that leaves out "answerable" is still read', async () => {
  const { parseAnswer } = await import('./llm.js');
  const reply = { answer: 'a', citations: [{ source: 'S1', quote: 'q' }] };
  assert.deepEqual(parseAnswer(JSON.stringify(reply)), { answerable: true, ...reply });
});

test('the fallback model is asked only when the first call fails', async (t) => {
  const { ask } = await import('./llm.js');
  const reply = { answerable: true, answer: 'a', citations: [{ source: 'S1', quote: 'q' }] };
  const ok = () => Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
  let firstStatus = 429;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(new URL(url).hostname);
    return url.includes('openrouter') && firstStatus !== 200 ? new Response('', { status: firstStatus }) : ok();
  });

  assert.deepEqual(await ask('q'), reply);
  assert.deepEqual(asked.splice(0), ['openrouter.ai', 'api.openai.com']);
  firstStatus = 200;
  await ask('q');
  assert.deepEqual(asked.splice(0), ['openrouter.ai']);
  firstStatus = 404; // OpenRouter: no provider matches the data policy
  await assert.rejects(ask('q'), { status: 404 });
  assert.deepEqual(asked, ['openrouter.ai']);
});
