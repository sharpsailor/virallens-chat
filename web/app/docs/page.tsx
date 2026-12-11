'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, uploadDoc, type Doc } from '@/lib/api';
import { supabase } from '@/lib/supabase';

export default function Docs() {
  const router = useRouter();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [error, setError] = useState('');

  const refresh = useCallback(() => api<Doc[]>('/docs').then(setDocs).catch((e) => setError(e.message)), []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => (data.session ? refresh() : router.push('/')));
  }, [refresh, router]);

  async function onFile(file?: File) {
    if (!file) return;
    setError('');
    try {
      await uploadDoc(file);
    } catch (e) {
      setError((e as Error).message);
    }
    refresh();
  }

  async function remove(id: string) {
    if (!confirm('Delete permanently? Answers that cited it are deleted too.')) return;
    await api(`/docs/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    refresh();
  }

  return (
    <main className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your documents</h1>
        <button className="text-sm underline" onClick={() => supabase.auth.signOut().then(() => router.push('/'))}>Sign out</button>
      </div>
      <input type="file" accept=".pdf,.txt,.md" onChange={(e) => onFile(e.target.files?.[0])} />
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
      {/* TODO: chat panel with citations */}
    </main>
  );
}
