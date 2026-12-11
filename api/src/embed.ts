import { env } from './env.js';

const BATCH = 32; // matches the edge function's per-call cap

/** Embeds via the Supabase `embed` edge function (gte-small, 384 dims), as the calling user. */
export async function embed(token: string, inputs: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < inputs.length; i += BATCH) {
    const res = await fetch(`${env.SUPABASE_URL}/functions/v1/embed`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, apikey: env.SUPABASE_ANON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ inputs: inputs.slice(i, i + BATCH) }),
    });
    if (!res.ok) throw new Error(`embed failed: ${res.status}`);
    const { embeddings } = (await res.json()) as { embeddings: number[][] };
    if (embeddings.length !== Math.min(BATCH, inputs.length - i)) throw new Error('embed returned wrong count');
    out.push(...embeddings);
  }
  return out;
}

/** pgvector text form, which PostgREST accepts for vector columns. */
export const toVector = (v: number[]) => `[${v.join(',')}]`;
