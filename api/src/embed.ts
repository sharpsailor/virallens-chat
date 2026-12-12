import { env } from './env.js';
import { log } from './log.js';

// gte-small in an Edge Function has a per-request compute limit: measured on the hosted project,
// a lone call takes 6 full-size chunks but not 8 (546), and less when calls run in parallel. This limits one request, not the document.
const BATCH = 2;
const PARALLEL = 4; // ponytail: the platform's compute limit is the ceiling; more callers mostly add failures

async function embedBatch(token: string, inputs: string[], attempt = 0): Promise<number[][]> {
  const res = await fetch(`${env.SUPABASE_URL}/functions/v1/embed`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, apikey: env.SUPABASE_ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ inputs }),
  });
  if (!res.ok) {
    // Only the platform's short error code is logged: a body could echo the input, which is document text.
    const { code } = (await res.json().catch(() => ({}))) as { code?: string };
    log('embed call failed', { status: res.status, code, inputs: inputs.length, attempt });
    if (![429, 502, 503, 504, 546].includes(res.status)) throw new Error(`embed failed: ${res.status}`);
    // out of compute: ask for less at a time
    if (inputs.length > 1) {
      const mid = Math.ceil(inputs.length / 2);
      return [...(await embedBatch(token, inputs.slice(0, mid))), ...(await embedBatch(token, inputs.slice(mid)))];
    }
    if (attempt >= 2) throw new Error(`embed failed: ${res.status}`);
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    return embedBatch(token, inputs, attempt + 1);
  }
  const { embeddings } = (await res.json()) as { embeddings: number[][] };
  if (embeddings.length !== inputs.length) throw new Error('embed returned wrong count');
  return embeddings;
}

/** Embeds via the Supabase `embed` edge function (gte-small, 384 dims), as the calling user. Order is kept. `onDone` gets the running count. */
export async function embed(token: string, inputs: string[], onDone?: (count: number) => void): Promise<number[][]> {
  const batches: string[][] = [];
  for (let i = 0; i < inputs.length; i += BATCH) batches.push(inputs.slice(i, i + BATCH));
  const out: number[][][] = [];
  let next = 0;
  let count = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, batches.length) }, async () => {
      while (next < batches.length) {
        const i = next++;
        out[i] = await embedBatch(token, batches[i]);
        onDone?.((count += batches[i].length));
      }
    }),
  );
  return out.flat();
}

/** pgvector text form, which PostgREST accepts for vector columns. */
export const toVector = (v: number[]) => `[${v.join(',')}]`;
