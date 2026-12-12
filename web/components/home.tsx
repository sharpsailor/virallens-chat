'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, uploadDoc, watchDocs, when, type Doc } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import Chat from './chat';
import Icon, { Logo } from './icons';
import Preview, { type Opened } from './preview';

const STATUS: Record<Doc['status'], string> = { uploading: 'Uploading', processing: 'Reading', ready: 'Ready', failed: 'Not added' };

/** A file chooser that looks like whatever is inside it. */
function FilePicker({ onPick, disabled, label, className, children }: {
  onPick: (file?: File) => void;
  disabled: boolean;
  label: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <label className={className} title={label}>
      {children}
      <input
        type="file"
        accept=".pdf,.txt,.md"
        className="sr-only"
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          onPick(e.target.files?.[0]);
          e.target.value = ''; // lets the same file be picked again
        }}
      />
    </label>
  );
}

export default function Home({ userId }: { userId: string }) {
  const [open, setOpen] = useState(true); // documents sidebar
  const [docs, setDocs] = useState<Doc[]>(); // undefined = still loading
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState('');
  const [dragging, setDragging] = useState(false);
  const [previewing, setPreviewing] = useState<Opened>();
  // Bumped when a ready document disappears (deleted or replaced): the server deletes answers that cited
  // it, so the chat drops them too.
  const [epoch, setEpoch] = useState(0);
  const readyIds = useRef<string[]>([]);

  const show = useCallback((next: Doc[]) => {
    if (readyIds.current.some((id) => !next.some((d) => d.id === id))) setEpoch((n) => n + 1);
    readyIds.current = next.filter((d) => d.status === 'ready').map((d) => d.id);
    setDocs(next);
  }, []);
  const refresh = useCallback(() => api<Doc[]>('/docs').then(show).catch((e) => setError(e.message)), [show]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Live status while anything is in flight; reconnects if the stream drops. Also covers a page reload.
  const busy = !!docs?.some((d) => d.status === 'uploading' || d.status === 'processing');
  useEffect(() => {
    if (!busy) return;
    const abort = new AbortController();
    (async () => {
      while (!abort.signal.aborted) {
        await watchDocs(show, abort.signal).catch(() => {});
        await new Promise((r) => setTimeout(r, 2000));
      }
    })();
    return () => abort.abort();
  }, [busy, show]);

  async function onFile(file?: File, replaces?: Doc) {
    if (!file || uploading) return;
    setError('');
    setUploading(file.name);
    try {
      await uploadDoc(file, refresh, replaces?.id);
    } catch (e) {
      setError(`${file.name}: ${(e as Error).message}`);
    }
    setUploading('');
    refresh();
  }

  async function remove(doc: Doc) {
    if (!confirm(`Delete ${doc.name} (added ${when(doc.uploadedAt)}) for good?\n\nAnswers that quoted it are deleted too.`)) return;
    await api(`/docs/${doc.id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    refresh();
  }

  const count = docs?.length ?? 0;
  const signOut = () => supabase.auth.signOut();

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:flex-row">
      {!open && (
        <nav aria-label="Documents" className="flex items-center gap-2 border-b bg-white p-3 lg:w-16 lg:flex-col lg:border-b-0 lg:border-r">
          <Logo />
          <button className="icon-btn lg:mt-3" aria-label="Show documents" title="Show documents" aria-expanded={false} onClick={() => setOpen(true)}>
            <Icon name="chevronRight" className="size-5 rotate-90 lg:rotate-0" />
          </button>
          <FilePicker onPick={onFile} disabled={!!uploading} label="Upload a document" className="icon-btn bg-action text-white hover:bg-action-dark hover:text-white">
            <Icon name="upload" />
          </FilePicker>
          <button
            className="icon-btn relative"
            aria-label={`Your documents: ${count}`}
            title={`Your documents: ${count}`}
            onClick={() => setOpen(true)}
          >
            <Icon name="files" />
            {count > 0 && (
              <span aria-hidden className="absolute -right-1 -top-1 min-w-4 rounded-full bg-ink px-1 text-center text-[11px] leading-4 text-white">
                {count}
              </span>
            )}
          </button>
          <button className="icon-btn ml-auto lg:ml-0 lg:mt-auto" aria-label="Sign out" title="Sign out" onClick={signOut}>
            <Icon name="signOut" />
          </button>
        </nav>
      )}
      <aside className={`${open ? 'flex' : 'hidden'} min-h-0 flex-col gap-4 border-b bg-white p-4 lg:w-84 lg:shrink-0 lg:border-b-0 lg:border-r`}>
        <div className="flex items-center gap-3">
          <Logo />
          <h1 className="flex-1 text-xl font-bold">Documents</h1>
          <button className="icon-btn" aria-label="Hide documents" title="Hide documents" aria-expanded={true} onClick={() => setOpen(false)}>
            <Icon name="chevronLeft" className="size-5 rotate-90 lg:rotate-0" />
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            onFile(e.dataTransfer.files[0]);
          }}
        >
          <FilePicker
            onPick={onFile}
            disabled={!!uploading}
            label="Upload a document"
            className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed p-4 text-center hover:border-action focus-within:outline-2 focus-within:outline-action ${dragging ? 'border-action bg-paper' : ''}`}
          >
            <Icon name="upload" className="size-6 text-action" />
            <span className="max-w-full truncate font-semibold text-action">{uploading ? `Uploading ${uploading}` : 'Upload a document'}</span>
            <span className="text-sm text-muted">Drop it here or click to choose. PDF, TXT or Markdown, up to 25 MB.</span>
          </FilePicker>
        </div>

        <details className="text-sm text-muted">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-ink">
            <Icon name="info" className="size-4" />
            File limits and tips
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Up to 25 MB, 2,000 pages or about 10 million characters per file. Long files take a few minutes.</li>
            <li>Scanned pages are read automatically: English only, up to 300 per file. Check numbers against the original.</li>
            <li>Uploading a file again adds a second copy. To swap in a newer version, use the replace button.</li>
          </ul>
        </details>

        {error && (
          <p role="alert" className="flex gap-2 text-sm text-danger">
            <Icon name="alert" className="size-4" />
            {error}
          </p>
        )}

        <ul aria-label="Your documents" className="min-h-0 flex-1 divide-y overflow-y-auto">
          {!docs && !error && <li className="py-3 text-muted">Loading your documents…</li>}
          {docs?.map((d) => (
            <li key={d.id} className="flex items-start gap-2 py-3">
              <Icon name="file" className={`mt-0.5 size-5 ${d.status === 'failed' ? 'text-danger' : 'text-action'}`} />
              <div className="min-w-0 flex-1">
                {d.status === 'ready' ? (
                  <button
                    className="block max-w-full truncate text-left font-semibold leading-snug hover:text-action hover:underline"
                    title={`Preview ${d.name}`}
                    onClick={() => setPreviewing(d)}
                  >
                    {d.name}
                  </button>
                ) : (
                  <p className="truncate font-semibold leading-snug" title={d.name}>
                    {d.name}
                  </p>
                )}
                <p className="text-sm text-muted">Added {when(d.uploadedAt)}</p>
                {d.status !== 'ready' && (
                  <p className={`text-sm ${d.status === 'failed' ? 'text-danger' : 'text-muted'}`}>
                    {STATUS[d.status]}
                    {d.status === 'processing' && ` ${d.progress}%`}
                    {d.error && `. ${d.error}`}
                    {d.replaces && d.status !== 'failed' && '. The old version stays until this is ready.'}
                  </p>
                )}
                {d.status === 'processing' && (
                  <progress className="progress mt-1" max={100} value={d.progress} aria-label={`Reading ${d.name}`} />
                )}
              </div>
              <div className="flex shrink-0">
                {(d.status === 'ready' || d.status === 'failed') && (
                  <FilePicker onPick={(f) => onFile(f, d)} disabled={!!uploading} label={`Replace ${d.name} with a newer file`} className="icon-btn size-8">
                    <Icon name="replace" className="size-4" />
                  </FilePicker>
                )}
                <button className="icon-btn size-8 hover:text-danger" aria-label={`Delete ${d.name}`} title={`Delete ${d.name}`} onClick={() => remove(d)}>
                  <Icon name="trash" className="size-4" />
                </button>
              </div>
            </li>
          ))}
          {docs?.length === 0 && !uploading && <li className="py-3 text-muted">No documents yet.</li>}
        </ul>

        <button className="flex items-center gap-2 self-start rounded-md text-sm text-muted hover:text-ink" onClick={signOut}>
          <Icon name="signOut" className="size-4" />
          Sign out
        </button>
      </aside>

      {previewing && <Preview key={previewing.id + previewing.cited?.quote} doc={previewing} onClose={() => setPreviewing(undefined)} />}

      <Chat
        key={epoch}
        userId={userId}
        docCount={docs?.filter((d) => d.status === 'ready').length}
        onOpen={(c) => setPreviewing({ id: c.documentId, name: c.docName, cited: { page: c.page, quote: c.quote } })}
      />
    </div>
  );
}
