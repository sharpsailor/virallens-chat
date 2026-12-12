import { supabase } from './supabase';

/** "12 Dec, 11:49:21" in the reader's own time zone: tells apart files with the same name. */
export const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export type Doc = { id: string; name: string; status: 'uploading' | 'processing' | 'ready' | 'failed'; progress: number; error: string | null; replaces?: string | null; uploadedAt: string };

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

/** Calls `onData` with each `data:` event of a server-sent event response. */
async function readEvents(res: Response, onData: (data: any) => void) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const events = (buffer + value).split('\n\n');
    buffer = events.pop()!;
    for (const e of events) if (e.startsWith('data: ')) onData(JSON.parse(e.slice(6)));
  }
}

export type Citation = { documentId: string; docName: string; uploadedAt?: string; page: number; quote: string; lowConfidence: boolean };
export type Reply = { conversationId: string; answered: boolean; answer: string; citations: Citation[]; caution: boolean };
export type Search = {
  stage: 'searching' | 'found' | 'reading' | 'checking';
  passages?: number;
  sources?: { docName: string; uploadedAt?: string; pages: number[] }[];
  closeEnough?: boolean;
};

/** Asks a question, reporting each stage of the search as the server reaches it. */
export async function askDocs(question: string, conversationId: string | undefined, onSearch: (s: Search) => void): Promise<Reply> {
  const res = await request('/chat', {
    method: 'POST',
    headers: { accept: 'text/event-stream' },
    body: JSON.stringify({ question, conversationId }),
  });
  let search: Search = { stage: 'searching' };
  let reply: Reply | undefined;
  let failure = '';
  await readEvents(res, ({ type, ...data }) => {
    if (type === 'reply') reply = data;
    else if (type === 'error') failure = data.error;
    else onSearch((search = { ...search, ...data, stage: type }));
  });
  if (!reply) throw new Error(failure || 'The connection dropped. Please try again.');
  return reply;
}

/** Reads the document status stream until the server ends it. fetch, not EventSource: the token stays in a header. */
export async function watchDocs(onDocs: (docs: Doc[]) => void, signal: AbortSignal) {
  await readEvents(await request('/docs/events', { signal }), onDocs);
}

// Browsers often report an empty/odd type for .md and the bucket only accepts these. The storage client
// sends a Blob's own type (the contentType option is ignored for Blobs), so re-wrap with the right one.
const MIME: Record<string, string> = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown' };

/**
 * register -> upload the bytes straight to Storage (Vercel caps API bodies at 4.5 MB) -> tell the API to
 * process. Returns once processing has started; the server finishes it even if this tab closes.
 */
export async function uploadDoc(file: File, onRegistered: () => void, replaces?: string) {
  const { id, path, token } = await api<{ id: string; path: string; token: string }>('/docs', {
    method: 'POST',
    body: JSON.stringify({ name: file.name, size: file.size, replaces }),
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
