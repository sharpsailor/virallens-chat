'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

type Citation = { docName: string; page: number; quote: string; lowConfidence: boolean };
type Reply = { conversationId: string; answered: boolean; answer: string; citations: Citation[]; caution: boolean };
type Turn = { question: string; reply?: Reply; error?: string };

export default function Chat({ hasDocs }: { hasDocs?: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [conversationId, setConversationId] = useState<string>();
  const end = useRef<HTMLDivElement>(null);
  const busy = turns.some((t) => !t.reply && !t.error);

  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ block: 'end' });
  }, [turns]);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 3 || busy) return;
    setQuestion('');
    setTurns((ts) => [...ts, { question: q }]);
    const settle = (patch: Partial<Turn>) => setTurns((ts) => ts.map((t, i) => (i === ts.length - 1 ? { ...t, ...patch } : t)));
    try {
      const reply = await api<Reply>('/chat', { method: 'POST', body: JSON.stringify({ question: q, conversationId }) });
      setConversationId(reply.conversationId);
      settle({ reply });
    } catch (err) {
      settle({ error: (err as Error).message });
    }
  }

  return (
    <main className="flex min-h-[70dvh] min-w-0 flex-1 flex-col lg:min-h-0" aria-label="Chat with your documents">
      <div className="flex-1 overflow-y-auto px-5 py-8">
        {turns.length === 0 && hasDocs !== undefined && (
          <div className="mx-auto max-w-2xl pt-10">
            <h2 className="text-3xl font-bold tracking-tight">{hasDocs ? 'What do you need to know?' : 'Start with a document'}</h2>
            <p className="mt-3 text-muted">
              {hasDocs
                ? 'Answers come only from your files, with the passage highlighted so you can check it. Ask one complete question at a time.'
                : 'Add a PDF or text file, then ask about it here.'}
            </p>
          </div>
        )}
        {/* Model output is rendered as plain text only: no markdown/HTML, so nothing in it can load or link anywhere. */}
        <ol className="mx-auto max-w-2xl space-y-10" aria-live="polite">
          {turns.map((t, i) => (
            <li key={i}>
              <h2 className="text-2xl font-bold leading-snug">{t.question}</h2>
              {!t.reply && !t.error && <p className="mt-3 text-muted">Searching your documents…</p>}
              {t.error && (
                <p role="alert" className="mt-3 text-danger">
                  {t.error}
                </p>
              )}
              {t.reply && !t.reply.answered && (
                <p className="mt-3 rounded-md border border-dashed bg-white p-4 text-muted">{t.reply.answer}</p>
              )}
              {t.reply?.answered && (
                <>
                  <p className="mt-3 whitespace-pre-wrap">{t.reply.answer}</p>
                  {t.reply.caution && (
                    <p className="mt-3 text-warn">Part of this comes from a table or scanned page that may have been misread. Check the original.</p>
                  )}
                  <ul className="mt-5 space-y-3" aria-label="Sources">
                    {t.reply.citations.map((c, j) => (
                      <li key={j} className="rounded-md border bg-white p-4">
                        <blockquote className="quote">
                          <mark>{c.quote}</mark>
                        </blockquote>
                        <p className="mt-2 text-sm text-muted">
                          {c.docName}, page {c.page}
                          {c.lowConfidence && <span className="text-warn"> (may be misread: check the original)</span>}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          ))}
        </ol>
        <div ref={end} />
      </div>

      <form onSubmit={ask} className="sticky bottom-0 border-t bg-paper px-5 py-4">
        <div className="mx-auto flex max-w-2xl gap-2">
          <label htmlFor="question" className="sr-only">
            Question
          </label>
          <input
            id="question"
            className="field"
            placeholder={hasDocs === false ? 'Add a document first' : 'Ask a question about your documents'}
            maxLength={2000}
            disabled={!hasDocs}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button className="btn" disabled={busy || !hasDocs || question.trim().length < 3}>
            Ask
          </button>
        </div>
      </form>
    </main>
  );
}
