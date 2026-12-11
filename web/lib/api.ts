import { supabase } from './supabase';

export type Doc = { id: string; name: string; status: 'uploading' | 'processing' | 'ready' | 'failed'; error: string | null };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(process.env.NEXT_PUBLIC_API_URL + path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${data.session?.access_token}`,
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
  return res.json();
}

/** register -> upload straight to Storage -> ingest. Re-uploading the same name replaces the old version. */
export async function uploadDoc(file: File) {
  const { id, path, token } = await api<{ id: string; path: string; token: string }>('/docs', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, size: file.size }),
  });
  const up = await supabase.storage.from('docs').uploadToSignedUrl(path, token, file);
  if (up.error) throw up.error;
  await api(`/docs/${id}/ingest`, { method: 'POST' });
}
