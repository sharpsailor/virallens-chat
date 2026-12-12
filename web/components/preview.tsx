'use client';
import { useEffect, useRef, useState } from 'react';
import { api, type Doc } from '@/lib/api';
import Icon from './icons';
import PdfPage from './pdf-page';
import { locateInText } from '@/lib/locate';

/** A document to show; with `cited`, opened at the quoted line. */
export type Opened = { id: string; name: string; cited?: { page: number; quote: string } };

export default function Preview({ doc, onClose }: { doc: Opened; onClose: () => void }) {
  const marked = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const isPdf = /\.pdf$/i.test(doc.name);

  useEffect(() => {
    dialog.current?.showModal();
    (async () => {
      const { url } = await api<{ url: string }>(`/docs/${doc.id}/url`);
      setUrl(url);
      if (isPdf) return;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Could not load the file.');
      setText(await res.text());
    })().catch((e) => setError(e.message));
  }, [doc.id, isPdf]);

  useEffect(() => {
    marked.current?.scrollIntoView({ block: 'center' });
  }, [text]);

  const at = doc.cited && text !== undefined ? locateInText(text, doc.cited.quote) : null;

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-label={doc.name}
      className="m-auto h-[90dvh] w-[min(56rem,95vw)] flex-col rounded-lg border bg-white text-ink backdrop:bg-ink/50 open:flex"
    >
      <header className="flex items-center gap-2 border-b px-4 py-2">
        <Icon name="file" className="size-5 text-action" />
        <h2 className="min-w-0 flex-1 truncate font-bold">{doc.name}</h2>
        {url && (
          <a className="icon-btn" href={doc.cited && isPdf ? `${url}#page=${doc.cited.page}` : url} target="_blank" rel="noreferrer" aria-label="Open in a new tab" title="Open in a new tab">
            <Icon name="external" />
          </a>
        )}
        <button className="icon-btn" aria-label="Close preview" title="Close preview" onClick={() => dialog.current?.close()}>
          <Icon name="close" />
        </button>
      </header>
      {error ? (
        <p role="alert" className="p-4 text-danger">
          {error}
        </p>
      ) : isPdf && url && doc.cited ? (
        <PdfPage url={url} page={doc.cited.page} quote={doc.cited.quote} />
      ) : isPdf && url ? (
        <iframe src={url} title={doc.name} className="w-full flex-1" />
      ) : text !== undefined ? (
        // Uploaded text is untrusted: shown as plain text, never rendered as HTML or markdown.
        <pre className="quote flex-1 overflow-auto p-5">
          {at ? (
            <>
              {text.slice(0, at[0])}
              <mark ref={marked}>{text.slice(at[0], at[1])}</mark>
              {text.slice(at[1])}
            </>
          ) : (
            text
          )}
        </pre>
      ) : (
        <p className="p-4 text-muted">Loading preview…</p>
      )}
    </dialog>
  );
}
