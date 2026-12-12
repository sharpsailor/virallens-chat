import { QueryTypes } from 'sequelize';
import { withUser, sequelize } from './db.js';
import { embed, toVector } from './embed.js';

export type Hit = {
  id: string;
  document_id: string;
  doc_name: string;
  page: number;
  kind: 'text' | 'table';
  low_confidence: boolean;
  content: string;
  sim: number; // cosine similarity to the question (1 = identical)
};

/**
 * Hybrid search (vector + full-text, fused with RRF in the match_chunks SQL function) over the
 * caller's ready documents only. The one raw query in the app: pgvector and RRF can't be
 * expressed as Sequelize queries. RLS + the function's auth.uid() filter scope it to the user.
 */
export async function retrieve(userId: string, token: string, question: string, k = 8): Promise<Hit[]> {
  const [vec] = await embed(token, [question]);
  return withUser(userId, (t) =>
    sequelize.query<Hit>('select * from match_chunks(cast(:emb as extensions.vector), :q, :k)', {
      replacements: { emb: toVector(vec), q: question, k },
      type: QueryTypes.SELECT,
      transaction: t,
    }),
  );
}
