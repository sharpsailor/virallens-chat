'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, uploadDoc, type Doc } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import Chat from './chat';

export default function Docs() {
  const router = useRouter();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  // Bumped when documents change: the server deletes answers that cited a removed/replaced file, so drop them here too.
  const [epoch, setEpoch] = useState(0);

  const refresh = useCallback(() => api<Doc[]>('/docs').then(setDocs).catch((e) => setError(e.message)), []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => (data.session ? refresh() : router.push('/')));
  }, [refresh, router]);

  async function onFile(file?: File) {
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      await uploadDoc(file);
      if (docs.some((d) => d.name === file.name)) setEpoch((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
    setUploading(false);
    refresh();
  }

  async function remove(id: string) {
    if (!confirm('Delete permanently? Answers that cited it are deleted too.')) return;
    await api(`/docs/${id}`, { method: 'DELETE' })
      .then(() => setEpoch((n) => n + 1))
      .catch((e) => setError(e.message));
    refresh();
  }

  return (
    <main className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your documents</h1>
        <button className="text-sm underline" onClick={() => supabase.auth.signOut().then(() => router.push('/'))}>Sign out</button>
      </div>
      <input
        type="file"
        accept=".pdf,.txt,.md"
        aria-label="Upload a document"
        className="block text-sm file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:text-white disabled:opacity-50"
        disabled={uploading}
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = ''; // lets the same filename be picked again (new version)
        }}
      />
      {uploading && <p className="text-slate-500">Uploading and reading your document…</p>}
      {error && <p className="text-red-600">{error}</p>}
      <ul className="divide-y rounded border">
        {docs.map((d) => (
          <li key={d.id} className="flex items-center justify-between p-3">
            <span>{d.name} <em className="text-sm text-slate-500">{d.status}{d.error && `: ${d.error}`}</em></span>
            <button className="text-sm text-red-600" onClick={() => remove(d.id)}>Delete</button>
          </li>
        ))}
        {docs.length === 0 && <li className="p-3 text-slate-500">No documents yet.</li>}
      </ul>
      <Chat key={epoch} />
    </main>
  );
}
