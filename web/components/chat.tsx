'use client';
import { useEffect, useRef, useState } from 'react';
import { askDocs, when, type Reply, type Search } from '@/lib/api';

type Turn = { question: string; search?: Search; reply?: Reply; error?: string };

const files = (n: number) => `${n} ${n === 1 ? 'document' : 'documents'}`;

/** The stages of one search, ticking off as they happen. Only real server events: no fake progress. */
function Steps({ search, docCount }: { search: Search; docCount: number }) {
  const at = ['searching', 'found', 'reading', 'checking'].indexOf(search.stage);
  const found = at >= 1;
  return (
    <ol className="mt-3 space-y-2 text-muted">
      <Step done={found}>
        Searching {files(docCount)} by meaning and by keywords
      </Step>
      {found && (
        <Step done>
          Picked the {search.passages} closest passages
          <Sources search={search} />
        </Step>
      )}
      {at >= 2 && <Step done={at >= 3}>Reading them to write an answer</Step>}
      {at >= 3 && <Step done={false}>Checking every quote against your files</Step>}
    </ol>
  );
}

function Step({ done, children }: { done: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className={done ? 'text-action' : 'motion-safe:animate-pulse'}>
        {done ? '✓' : '●'}
      </span>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

function Sources({ search }: { search: Search }) {
  return (
    <ul className="text-sm">
      {search.sources?.map((s) => (
        <li key={s.docName + s.uploadedAt} className="truncate">
          {s.docName}
          {s.uploadedAt && ` (uploaded ${when(s.uploadedAt)})`}, {s.pages.length === 1 ? 'page' : 'pages'} {s.pages.join(', ')}
        </li>
      ))}
    </ul>
  );
}

export default function Chat({ docCount }: { docCount?: number }) {
  const hasDocs = docCount === undefined ? undefined : docCount > 0;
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
      const reply = await askDocs(q, conversationId, (search) => settle({ search }));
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
              {!t.reply && !t.error && <Steps search={t.search ?? { stage: 'searching' }} docCount={docCount ?? 0} />}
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
                          {c.docName}{c.uploadedAt && ` (uploaded ${when(c.uploadedAt)})`}, page {c.page}
                          {c.lowConfidence && <span className="text-warn"> (may be misread: check the original)</span>}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {t.reply && t.search?.sources && (
                <details className="mt-4 text-sm text-muted">
                  <summary className="cursor-pointer underline underline-offset-4">How this was searched</summary>
                  <p className="mt-2">
                    {t.search.passages} closest passages{t.search.closeEnough ? '' : ', none close enough to answer from'}:
                  </p>
                  <Sources search={t.search} />
                </details>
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
