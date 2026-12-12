'use client';
import { useEffect, useRef, useState } from 'react';
import { api, askDocs, when, type Citation, type Reply, type Search } from '@/lib/api';
import Icon from './icons';

type Turn = { question: string; search?: Search; reply?: Reply; error?: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The stages of one search, ticking off as they happen. Only real server events: no fake progress. */
function Steps({ search, docCount }: { search: Search; docCount: number }) {
  const at = ['searching', 'found', 'reading', 'checking'].indexOf(search.stage);
  const found = at >= 1;
  return (
    <ol className="mt-4 space-y-2 rounded-md border bg-white p-4 text-muted">
      <Step done={found}>{found ? 'Searched' : 'Searching'} {plural(docCount, 'document')}</Step>
      {found && (
        <Step done>
          {search.closeEnough ? `Found ${plural(search.passages!, 'related passage')}` : 'Nothing closely related found'}
          {search.closeEnough && <Sources search={search} />}
        </Step>
      )}
      {at >= 2 && <Step done={at >= 3}>Writing the answer</Step>}
      {at >= 3 && <Step done={false}>Checking each quote against your files</Step>}
    </ol>
  );
}

function Step({ done, children }: { done: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className="grid h-6 w-5 shrink-0 place-items-center">
        {done ? <Icon name="check" className="size-4 text-action" /> : <span className="size-2 rounded-full bg-action motion-safe:animate-pulse" />}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

function Sources({ search }: { search: Search }) {
  return (
    <ul className="mt-1 space-y-1 text-sm">
      {search.sources?.map((s) => (
        <li key={s.docName + s.uploadedAt} className="flex items-center gap-1.5">
          <Icon name="file" className="size-4" />
          <span className="min-w-0 truncate">
            {s.docName}
            {s.uploadedAt && ` (added ${when(s.uploadedAt)})`}, {s.pages.length === 1 ? 'page' : 'pages'} {s.pages.join(', ')}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Answer({ reply, onOpen }: { reply: Reply; onOpen: (c: Citation) => void }) {
  return (
    <>
      {!reply.answered && (
        <p className="mt-3 flex gap-3 rounded-md border border-dashed bg-white p-4 text-muted">
          <Icon name="info" className="mt-0.5 size-5" />
          {reply.answer}
        </p>
      )}
      {reply.answered && (
        <>
          <p className="mt-3 whitespace-pre-wrap">{reply.answer}</p>
          {reply.caution && (
            <p className="mt-3 flex gap-2 text-warn">
              <Icon name="alert" className="mt-1 size-4" />
              Part of this comes from a table or scanned page that may have been misread. Check the original.
            </p>
          )}
          <ul className="mt-5 space-y-3" aria-label="Sources">
            {reply.citations.map((c, j) => (
              <li key={j}>
                <button
                  className="group block w-full rounded-md border bg-white p-4 text-left hover:border-action"
                  title="Open the page this came from"
                  onClick={() => onOpen(c)}
                >
                  <span className="quote block">
                    <mark>{c.quote}</mark>
                  </span>
                  <span className="mt-2 flex items-center gap-1.5 text-sm text-muted">
                    <Icon name="file" className="size-4" />
                    <span className="min-w-0 flex-1">
                      {c.docName}
                      {c.uploadedAt && ` (added ${when(c.uploadedAt)})`}, page {c.page}
                      {c.lowConfidence && <span className="text-warn">. May be misread, check the original.</span>}
                    </span>
                    <span className="flex items-center gap-1 text-action group-hover:underline">
                      Open page
                      <Icon name="external" className="size-4" />
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

type OnOpen = (c: Citation) => void;
type Past = { question: string; askedAt: string; reply: Reply };

/** Earlier questions, newest first; each opens to its answer and sources. */
function History({ onCleared, onOpen }: { onCleared: () => void; onOpen: OnOpen }) {
  const [past, setPast] = useState<Past[]>(); // undefined = loading
  const [error, setError] = useState('');

  useEffect(() => {
    api<Past[]>('/chat')
      .then((turns) => setPast(turns.reverse()))
      .catch((e) => setError(`Couldn't load your history: ${e.message}`));
  }, []);

  async function clear() {
    if (!confirm('Delete your whole chat history for good?')) return;
    try {
      await api('/chat', { method: 'DELETE' });
      setPast([]);
      setError('');
      onCleared();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      {error && (
        <p role="alert" className="mb-4 text-danger">
          {error}
        </p>
      )}
      {!past && !error && <p className="text-muted">Loading your history…</p>}
      {past?.length === 0 && <p className="text-muted">No past questions yet.</p>}
      {!!past?.length && (
        <>
          <div className="mb-3 flex items-center justify-between gap-3 text-sm text-muted">
            <p>Your last {plural(past.length, 'question')}</p>
            <button className="flex items-center gap-1.5 rounded-md hover:text-danger" onClick={clear}>
              <Icon name="trash" className="size-4" />
              Clear history
            </button>
          </div>
          <ul className="space-y-2">
            {past.map((t, i) => (
              <li key={t.askedAt + i}>
                <details className="group rounded-md border bg-white">
                  <summary className="flex cursor-pointer list-none items-start gap-2 p-3">
                    <Icon name="chevronRight" className="mt-1 size-4 text-muted group-open:rotate-90" />
                    <span className="min-w-0 flex-1 font-semibold">{t.question}</span>
                    <span className="shrink-0 text-sm text-muted">{when(t.askedAt)}</span>
                  </summary>
                  <div className="border-t px-4 pb-4">
                    <Answer reply={t.reply} onOpen={onOpen} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default function Chat({ docCount, onOpen }: { docCount?: number; onOpen: OnOpen }) {
  const hasDocs = docCount === undefined ? undefined : docCount > 0;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [conversationId, setConversationId] = useState<string>();
  const end = useRef<HTMLDivElement>(null);
  const busy = turns.some((t) => !t.reply && !t.error);
  const [tab, setTab] = useState<'chat' | 'history'>('chat');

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
      <nav aria-label="Chat views" className="flex justify-center gap-6 border-b bg-white px-5">
        {(['chat', 'history'] as const).map((name) => (
          <button
            key={name}
            aria-current={tab === name ? 'page' : undefined}
            className={`-mb-px flex items-center gap-1.5 border-b-2 py-3 font-semibold ${tab === name ? 'border-action text-action' : 'border-transparent text-muted hover:text-ink'}`}
            onClick={() => setTab(name)}
          >
            <Icon name={name === 'chat' ? 'chat' : 'clock'} className="size-4" />
            {name === 'chat' ? 'Chat' : 'History'}
          </button>
        ))}
      </nav>

      {tab === 'history' && (
        <div className="flex-1 overflow-y-auto px-5 py-8">
          <History
            onOpen={onOpen}
            onCleared={() => {
              setTurns([]);
              setConversationId(undefined);
            }}
          />
        </div>
      )}

      {/* hidden rather than unmounted: an answer in progress keeps arriving while History is open */}
      <div className={`flex-1 overflow-y-auto px-5 py-8 ${tab === 'chat' ? '' : 'hidden'}`}>
        {turns.length === 0 && hasDocs !== undefined && (
          <div className="mx-auto max-w-2xl pt-10">
            <Icon name={hasDocs ? 'search' : 'upload'} className="size-10 text-action" />
            <h2 className="mt-4 text-3xl font-bold tracking-tight">{hasDocs ? 'What would you like to know?' : 'Upload your first document'}</h2>
            <p className="mt-3 text-muted">
              {hasDocs
                ? 'Answers come only from your documents, with the supporting passage highlighted so you can check it. Write each question in full, as earlier ones are not carried over.'
                : 'Add a PDF or text file on the left, then ask questions about it here.'}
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
              {t.reply && <Answer reply={t.reply} onOpen={onOpen} />}
              {t.reply && t.search?.sources && (
                <details className="mt-4 text-sm text-muted">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-ink">
                    <Icon name="search" className="size-4" />
                    Where I looked
                  </summary>
                  <p className="mt-2">
                    {plural(t.search.passages ?? 0, 'passage')} compared{t.search.closeEnough ? '' : ', none close enough to answer from'}
                  </p>
                  <Sources search={t.search} />
                </details>
              )}
            </li>
          ))}
        </ol>
        <div ref={end} />
      </div>

      <form onSubmit={ask} className={`sticky bottom-0 border-t bg-paper px-5 py-4 ${tab === 'chat' ? '' : 'hidden'}`}>
        <div className="mx-auto flex max-w-2xl gap-2">
          <label htmlFor="question" className="sr-only">
            Question
          </label>
          <input
            id="question"
            className="field"
            placeholder={hasDocs === false ? 'Upload a document to start asking' : 'Ask a question about your documents'}
            maxLength={2000}
            disabled={!hasDocs}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button className="btn flex items-center gap-1.5" disabled={busy || !hasDocs || question.trim().length < 3}>
            Ask
            <Icon name="send" className="size-4" />
          </button>
        </div>
      </form>
    </main>
  );
}
