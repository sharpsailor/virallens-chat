import { supabase } from './supabase';

export type Doc = { id: string; name: string; status: 'uploading' | 'processing' | 'ready' | 'failed'; progress: number; error: string | null };

async function request(path: string, init: RequestInit = {}) {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(process.env.NEXT_PUBLIC_API_URL + path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${data.session?.access_token}`,
      ...init.headers,
    },
  });
  // The server no longer accepts this session (e.g. signed out elsewhere): drop it so the sign-in form shows.
  if (res.status === 401) await supabase.auth.signOut({ scope: 'local' });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
  return res;
}

export const api = async <T>(path: string, init: RequestInit = {}): Promise<T> => (await request(path, init)).json();

/** Reads the document status stream until the server ends it. fetch, not EventSource: the token stays in a header. */
export async function watchDocs(onDocs: (docs: Doc[]) => void, signal: AbortSignal) {
  const reader = (await request('/docs/events', { signal })).body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const events = (buffer + value).split('\n\n');
    buffer = events.pop()!;
    for (const e of events) if (e.startsWith('data: ')) onDocs(JSON.parse(e.slice(6)));
  }
}

// Browsers often report an empty/odd type for .md and the bucket only accepts these. The storage client
// sends a Blob's own type (the contentType option is ignored for Blobs), so re-wrap with the right one.
const MIME: Record<string, string> = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown' };

/**
 * register -> upload the bytes straight to Storage (Vercel caps API bodies at 4.5 MB) -> tell the API to
 * process. Returns once processing has started; the server finishes it even if this tab closes.
 */
export async function uploadDoc(file: File, onRegistered: () => void) {
  const { id, path, token } = await api<{ id: string; path: string; token: string }>('/docs', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, size: file.size }),
  });
  onRegistered();
  const up = await supabase.storage.from('docs').uploadToSignedUrl(
    path,
    token,
    new Blob([file], { type: MIME[file.name.split('.').pop()!.toLowerCase()] }),
  );
  if (up.error) {
    await api(`/docs/${id}`, { method: 'DELETE' }).catch(() => {}); // don't leave a half-uploaded entry behind
    throw up.error;
  }
  await api(`/docs/${id}/ingest`, { method: 'POST' });
}
