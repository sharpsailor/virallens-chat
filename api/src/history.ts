import { norm } from './answer.js';
import { withUser } from './db.js';
import { Chunk, Conversation, Document, Message, MessageCitation } from './models.js';

const MAX_TURNS = 50;

/** A question and its answer are written in one transaction, so they share a conversation and a timestamp. */
export const turnKey = (m: { conversationId: string; createdAt?: Date }) => `${m.conversationId}|${m.createdAt!.getTime()}`;

/** Upload time, only for ready files that share their name with another: enough to tell them apart. */
export function uploadLabel(docs: Document[]) {
  return (id: string) => {
    const doc = docs.find((d) => d.id === id);
    return doc && docs.some((d) => d.id !== id && d.name === doc.name) ? doc.createdAt!.toISOString() : undefined;
  };
}

/** The caller's latest questions and answers, oldest first. */
export function listHistory(userId: string) {
  return withUser(userId, async (t) => {
    const messages = await Message.findAll({ order: [['createdAt', 'DESC']], limit: MAX_TURNS * 2, transaction: t });
    const turns = new Map<string, { user?: Message; assistant?: Message }>();
    for (const m of messages.reverse()) turns.set(turnKey(m), { ...turns.get(turnKey(m)), [m.role]: m });
    // a question whose answer is gone (its document was deleted) is not shown
    const complete = [...turns.values()].filter((x) => x.user && x.assistant);

    const cites = await MessageCitation.findAll({ where: { messageId: complete.map((x) => x.assistant!.id) }, transaction: t });
    const docs = await Document.findAll({ attributes: ['id', 'name', 'createdAt'], where: { status: 'ready' }, transaction: t });
    // the "may be misread" warning is not stored with the citation: recover it from the quoted chunk
    const doubtful = await Chunk.findAll({
      attributes: ['documentId', 'page', 'content'],
      where: { documentId: [...new Set(cites.map((c) => c.documentId))], lowConfidence: true },
      transaction: t,
    });
    const uploadedAt = uploadLabel(docs);

    return complete.map(({ user, assistant }) => {
      const citations = cites
        .filter((c) => c.messageId === assistant!.id)
        .map((c) => ({
          documentId: c.documentId,
          docName: docs.find((d) => d.id === c.documentId)?.name ?? '',
          uploadedAt: uploadedAt(c.documentId),
          page: c.page,
          quote: c.quote,
          lowConfidence: doubtful.some((d) => d.documentId === c.documentId && d.page === c.page && norm(d.content).includes(norm(c.quote))),
        }));
      return {
        question: user!.content,
        askedAt: assistant!.createdAt!,
        reply: {
          conversationId: assistant!.conversationId,
          answered: citations.length > 0, // answers always cite; refusals never do
          answer: assistant!.content,
          citations,
          caution: citations.some((c) => c.lowConfidence),
        },
      };
    });
  });
}

/** Messages and citations go with their conversations (cascade). */
export const clearHistory = (userId: string) => withUser(userId, (t) => Conversation.destroy({ where: { userId }, transaction: t }));
