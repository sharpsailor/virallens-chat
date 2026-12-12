'use client';
import { useState } from 'react';
import { api } from '@/lib/api';

type Citation = { docName: string; page: number; quote: string; lowConfidence: boolean };
type Reply = { conversationId: string; answered: boolean; answer: string; citations: Citation[]; caution: boolean };
type Turn = { question: string; reply?: Reply; error?: string };

export default function Chat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [conversationId, setConversationId] = useState<string>();
  const busy = turns.some((t) => !t.reply && !t.error);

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
    <section className="space-y-4" aria-label="Chat with your documents">
      <h2 className="text-xl font-semibold">Ask your documents</h2>
      {/* Model output is rendered as plain text only: no markdown/HTML, so nothing in it can load or link anywhere. */}
      <ol className="space-y-4" aria-live="polite">
        {turns.map((t, i) => (
          <li key={i} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-slate-900 px-3 py-2 text-white">{t.question}</p>
            {!t.reply && !t.error && <p className="text-slate-500">Searching your documents…</p>}
            {t.error && <p className="text-red-700">{t.error}</p>}
            {t.reply && (
              <div className={`rounded-lg border p-3 ${t.reply.answered ? '' : 'border-amber-300 bg-amber-50'}`}>
                <p className="whitespace-pre-wrap">{t.reply.answer}</p>
                {t.reply.caution && (
                  <p className="mt-2 text-sm text-amber-800">Part of this comes from a table that may have been misread. Check the original.</p>
                )}
                {t.reply.citations.length > 0 && (
                  <ul className="mt-3 space-y-2 border-t pt-2">
                    {t.reply.citations.map((c, j) => (
                      <li key={j} className="text-sm">
                        <span className="font-medium">
                          {c.docName}, page {c.page}
                        </span>
                        {c.lowConfidence && <span className="ml-2 text-amber-800">(table, low confidence)</span>}
                        <blockquote className="mt-1 whitespace-pre-wrap border-l-2 pl-2 text-slate-600">{c.quote}</blockquote>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      <form onSubmit={ask} className="flex gap-2">
        <label htmlFor="question" className="sr-only">
          Question
        </label>
        <input
          id="question"
          className="flex-1 rounded border p-2"
          placeholder="Ask a question about your documents"
          maxLength={2000}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50" disabled={busy || question.trim().length < 3}>
          Ask
        </button>
      </form>
    </section>
  );
}
