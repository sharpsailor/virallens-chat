'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, uploadDoc, watchDocs, when, type Doc } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import Chat from './chat';
import Preview from './preview';

const STATUS: Record<Doc['status'], string> = { uploading: 'Uploading…', processing: 'Processing', ready: 'Ready', failed: 'Failed' };

export default function Home() {
  const [open, setOpen] = useState(true); // documents sidebar
  const [docs, setDocs] = useState<Doc[]>(); // undefined = still loading
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState('');
  const [dragging, setDragging] = useState(false);
  const [previewing, setPreviewing] = useState<Doc>();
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
    if (!confirm(`Permanently delete ${doc.name}, uploaded ${when(doc.uploadedAt)}? Answers that quoted it are deleted too.`)) return;
    await api(`/docs/${doc.id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    refresh();
  }

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:flex-row">
      {!open && (
        <div className="border-b bg-white p-3 lg:border-b-0 lg:border-r">
          <button
            className="font-semibold text-action lg:[writing-mode:vertical-rl]"
            aria-expanded={false}
            onClick={() => setOpen(true)}
          >
            Show documents{docs ? ` (${docs.length})` : ''}
          </button>
        </div>
      )}
      <aside className={`${open ? 'flex' : 'hidden'} flex-col gap-4 border-b bg-white p-5 lg:w-80 lg:shrink-0 lg:border-b-0 lg:border-r`}>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold">Your documents</h1>
          <button className="text-sm text-muted underline underline-offset-4" aria-expanded={true} onClick={() => setOpen(false)}>
            Hide
          </button>
        </div>

        <label
          className={`block cursor-pointer rounded-lg border-2 border-dashed p-4 text-center focus-within:outline-2 focus-within:outline-action ${dragging ? 'border-action bg-paper' : ''}`}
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
          <span className="font-semibold text-action">{uploading ? `Uploading ${uploading}…` : 'Add a document'}</span>
          <span className="block text-sm text-muted">Drop or choose a PDF, TXT or MD file, up to 25 MB</span>
          <input
            type="file"
            accept=".pdf,.txt,.md"
            className="sr-only"
            disabled={!!uploading}
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = ''; // lets the same file be picked again
            }}
          />
        </label>

        <details className="text-sm text-muted">
          <summary className="cursor-pointer underline underline-offset-4">What can I upload?</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Files up to 25 MB, 2,000 pages and about 10 million characters. Long files take a few minutes.</li>
            <li>Scanned pages: up to 300 per file, English only, no larger than about A2. Scans can be misread, so check the original.</li>
            <li>Every upload is kept as its own file. To swap in a newer version, use Replace.</li>
          </ul>
        </details>

        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}

        <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
          {!docs && !error && <li className="py-3 text-muted">Loading your documents…</li>}
          {docs?.map((d) => (
            <li key={d.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                {d.status === 'ready' ? (
                  <button
                    className="block max-w-full truncate text-left font-semibold hover:text-action hover:underline"
                    title={`Preview ${d.name}`}
                    onClick={() => setPreviewing(d)}
                  >
                    {d.name}
                  </button>
                ) : (
                  <p className="truncate font-semibold" title={d.name}>
                    {d.name}
                  </p>
                )}
                <p className="text-sm text-muted">
                  Uploaded {when(d.uploadedAt)}
                  {d.replaces && d.status !== 'ready' && '. Replaces an older file once ready'}
                </p>
                <p className={`text-sm ${d.status === 'failed' ? 'text-danger' : 'text-muted'}`}>
                  {STATUS[d.status]}
                  {d.status === 'processing' && ` ${d.progress}%`}
                  {d.error && `. ${d.error}`}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 text-sm text-muted">
                {(d.status === 'ready' || d.status === 'failed') && (
                  <label className="cursor-pointer underline underline-offset-4 hover:text-action focus-within:outline-2 focus-within:outline-action">
                    Replace<span className="sr-only"> {d.name}</span>
                    <input
                      type="file"
                      accept=".pdf,.txt,.md"
                      className="sr-only"
                      disabled={!!uploading}
                      onChange={(e) => {
                        onFile(e.target.files?.[0], d);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
                <button className="underline underline-offset-4 hover:text-danger" onClick={() => remove(d)}>
                  Delete<span className="sr-only"> {d.name}</span>
                </button>
              </div>
            </li>
          ))}
          {docs?.length === 0 && !uploading && <li className="py-3 text-muted">Nothing here yet. Add a file to start asking.</li>}
        </ul>

        <button
          className="self-start text-sm text-muted underline underline-offset-4"
          onClick={() => supabase.auth.signOut()}
        >
          Sign out
        </button>
      </aside>

      {previewing && <Preview key={previewing.id} doc={previewing} onClose={() => setPreviewing(undefined)} />}

      <Chat key={epoch} docCount={docs?.filter((d) => d.status === 'ready').length} />
    </div>
  );
}
