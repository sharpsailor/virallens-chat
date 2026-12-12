export type Block = { kind: 'text' | 'table'; text: string; lowConfidence?: boolean };
export type Page = { page: number; blocks: Block[] };
export type Chunk = { page: number; idx: number; kind: 'text' | 'table'; lowConfidence: boolean; content: string };

const MAX_CHARS = 1800; // ~450 tokens, well inside gte-small's window
const LEAD_CHARS = 700; // headings carried into a table chunk (a multi-line column header is long)
const HEADER_TABLE = 500; // a table this small is likely column headings for the next one

/** Hard-splits one oversized string on sentence/space boundaries. */
function splitLong(s: string): string[] {
  const out: string[] = [];
  while (s.length > MAX_CHARS) {
    let cut = Math.max(s.lastIndexOf('. ', MAX_CHARS), s.lastIndexOf(' ', MAX_CHARS));
    if (cut < MAX_CHARS / 2) cut = MAX_CHARS;
    out.push(s.slice(0, cut + 1).trim());
    s = s.slice(cut + 1);
  }
  if (s.trim()) out.push(s.trim());
  return out;
}

/** Tables stay whole; if too big, split by rows and repeat the header (first 2 markdown lines). */
function splitTable(md: string, max: number): string[] {
  if (md.length <= max) return [md];
  const lines = md.split('\n');
  const head = lines.slice(0, 2).join('\n');
  const out: string[] = [];
  let cur = head;
  for (const row of lines.slice(2)) {
    if (cur.length + row.length + 1 > max && cur !== head) {
      out.push(cur);
      cur = head;
    }
    cur += '\n' + row.slice(0, max); // a single absurd row is truncated rather than dropped silently
  }
  if (cur !== head) out.push(cur);
  return out;
}

/** Packs text paragraphs per page into ~MAX_CHARS chunks; tables become their own chunks. */
export function chunkPages(pages: Page[]): Chunk[] {
  const chunks: Chunk[] = [];
  const push = (page: number, kind: Chunk['kind'], lowConfidence: boolean, content: string) =>
    chunks.push({ page, idx: chunks.length, kind, lowConfidence, content });

  // What was just above a table: its title and column headings often sit outside it. Carried across pages,
  // because a heading can end one page and its table start the next.
  let lead = '';
  let afterTable = false; // text following a table opens a new section: the old table must not leak into it
  const remember = (s: string) => (lead = `${lead}\n${s}`.slice(-LEAD_CHARS).trim());

  for (const { page, blocks } of pages) {
    let buf = '';
    let doubtful = false;
    const flush = () => {
      if (buf.trim()) push(page, 'text', doubtful, buf.trim());
      buf = '';
      doubtful = false;
    };
    for (const b of blocks) {
      if (b.kind === 'table') {
        flush();
        // the headings count against the chunk size, so the rows don't fall outside the embedding window
        for (const part of splitTable(b.text, MAX_CHARS - lead.length)) push(page, 'table', !!b.lowConfidence, lead ? `${lead}\n${part}` : part);
        if (b.text.length <= HEADER_TABLE) remember(b.text);
        afterTable = true;
      } else {
        if (afterTable) lead = '';
        afterTable = false;
        for (const para of splitLong(b.text)) {
          if (buf && buf.length + para.length + 2 > MAX_CHARS) flush();
          buf += (buf ? '\n\n' : '') + para;
          doubtful ||= !!b.lowConfidence;
          remember(para);
        }
      }
    }
    flush();
  }
  return chunks;
}
