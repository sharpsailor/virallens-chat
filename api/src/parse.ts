import { getDocumentProxy } from 'unpdf';
import type { Block, Page } from './chunk.js';
import { ocrPages } from './ocr.js';

/** Safe to show to the user as the document's failure reason. */
export class UserError extends Error {}

export type Item = { str: string; x: number; y: number; w: number; h: number };
type Line = { y: number; h: number; cells: string[] };

const GAP = 12; // x-gap (pdf units) between words that we treat as a column break
const MIN_TABLE_ROWS = 3;
// Hostile-input caps: parsing runs inside a request, so bound the work.
const MAX_PAGES = 500;
const MAX_ITEMS_PAGE = 20_000;
const MAX_ITEMS_DOC = 300_000;
const MAX_COLS = 30; // wider than this is not a real table; padding rows to it would amplify output
const MAX_CHARS_DOC = 5_000_000;
const MAX_OCR_PAGES = 30; // a few seconds each
const MIN_PAGE_CHARS = 20; // less text than this = probably a scanned image
const MAX_OCR_AREA = 2_500_000; // square points (about A2): rendering a huge page would exhaust memory

/** Group positioned words into lines (same y), then split each line into cells at wide x-gaps. */
function toLines(items: Item[]): Line[] {
  const words = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const w of words) {
    // words are sorted by y (desc), so only the most recent row can match: O(n log n) overall
    const row = rows[rows.length - 1];
    row && row[0].y - w.y < Math.max(2, w.h * 0.3) ? row.push(w) : rows.push([w]);
  }
  return rows.map((r) => {
    r.sort((a, b) => a.x - b.x);
    const cells: string[] = [r[0].str.trim()];
    for (let i = 1; i < r.length; i++) {
      const gap = r[i].x - (r[i - 1].x + r[i - 1].w);
      if (gap > GAP) cells.push(r[i].str.trim());
      else cells[cells.length - 1] += (gap > 0.5 ? ' ' : '') + r[i].str.trim();
    }
    return { y: r[0].y, h: r.reduce((m, i) => Math.max(m, i.h), 0), cells };
  }).sort((a, b) => b.y - a.y);
}

const esc = (c: string) => c.replace(/\|/g, '\\|');

function tableBlock(rows: Line[]): Block {
  const counts = rows.map((r) => r.cells.length);
  const freq = new Map<number, number>();
  for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
  const cols = counts.reduce((m, c) => Math.max(m, c), 0);
  const mode = [...freq.entries()].reduce((best, e) => (e[1] > best[1] ? e : best))[0];
  const md = rows.map((r) => `| ${Array.from({ length: cols }, (_, i) => esc(r.cells[i] ?? '')).join(' | ')} |`);
  md.splice(1, 0, `|${' --- |'.repeat(cols)}`);
  // Rows whose cell count disagrees with the typical row (merged/wrapped cells) = we may have misread it.
  const ragged = counts.filter((c) => c !== mode).length / counts.length;
  return { kind: 'table', text: md.join('\n'), lowConfidence: ragged > 0.2 };
}

/** Pure: positioned words of ONE page -> text and table blocks in reading order. */
export function itemsToBlocks(items: Item[]): Block[] {
  const lines = toLines(items);
  const blocks: Block[] = [];
  let para: string[] = [];
  let run: Line[] = [];
  let prev: Line | undefined;

  const flushPara = () => {
    if (para.length) blocks.push({ kind: 'text', text: para.join(' ') });
    para = [];
  };
  const flushRun = () => {
    const cols = run.reduce((m, l) => Math.max(m, l.cells.length), 0);
    if (run.length >= MIN_TABLE_ROWS && cols <= MAX_COLS) {
      flushPara();
      blocks.push(tableBlock(run));
    } else {
      for (const l of run) para.push(l.cells.join(' '));
    }
    run = [];
  };

  for (const l of lines) {
    if (l.cells.length >= 2) {
      run.push(l);
    } else {
      flushRun();
      if (prev && prev.y - l.y > l.h * 1.8) flushPara(); // big vertical gap = new paragraph
      para.push(l.cells[0]);
    }
    prev = l;
  }
  flushRun();
  flushPara();
  return blocks;
}

export async function parsePdf(bytes: Uint8Array): Promise<Page[]> {
  const pdf = await getDocumentProxy(bytes.slice()); // pdf.js takes ownership of its buffer; OCR needs ours
  const scanned: number[] = [];
  if (pdf.numPages > MAX_PAGES) throw new UserError(`Too many pages (${MAX_PAGES} max).`);
  const pages: Page[] = [];
  let total = 0;
  let chars = 0;
  for (let n = 1; n <= pdf.numPages; n++) {
    const pdfPage = await pdf.getPage(n);
    const { items } = await pdfPage.getTextContent();
    total += items.length;
    if (items.length > MAX_ITEMS_PAGE || total > MAX_ITEMS_DOC) throw new UserError('Document is too complex to process.');
    const words: Item[] = items.flatMap((it) =>
      'str' in it ? [{ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || 10 }] : [],
    );
    const blocks = itemsToBlocks(words);
    chars += blocks.reduce((t, b) => t + b.text.length, 0);
    if (chars > MAX_CHARS_DOC) throw new UserError('Document is too large to process.');
    if (blocks.reduce((t, b) => t + b.text.length, 0) < MIN_PAGE_CHARS) {
      const [x0, y0, x1, y1] = pdfPage.view;
      if ((x1 - x0) * (y1 - y0) > MAX_OCR_AREA) throw new UserError('A scanned page is too large to read.');
      scanned.push(n);
    }
    pages.push({ page: n, blocks });
  }

  if (scanned.length > MAX_OCR_PAGES) {
    throw new UserError(`Too many scanned pages (${scanned.length}; ${MAX_OCR_PAGES} max).`);
  }
  if (scanned.length) {
    const read = await ocrPages(bytes, scanned).catch(() => {
      throw new UserError('Could not read the scanned pages (unreadable, or it took too long).');
    });
    for (const n of scanned) {
      const blocks = read.get(n) ?? [];
      pages[n - 1].blocks = blocks;
      chars += blocks.reduce((t, b) => t + b.text.length, 0);
      if (chars > MAX_CHARS_DOC) throw new UserError('Document is too large to process.');
    }
  }
  if (chars < MIN_PAGE_CHARS) throw new UserError('No readable text found.');
  return pages;
}

export function parseText(bytes: Uint8Array): Page[] {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const blocks: Block[] = text.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ kind: 'text', text: t }));
  if (!blocks.length) throw new UserError('The file is empty.');
  return [{ page: 1, blocks }]; // plain text has no pages; citations will say page 1
}

/** Dispatch by extension; PDFs must also carry the %PDF magic bytes (the extension is client-supplied). */
export async function parseDocument(name: string, bytes: Uint8Array): Promise<Page[]> {
  if (/\.pdf$/i.test(name)) {
    if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new UserError('Not a valid PDF file.');
    try {
      return await parsePdf(bytes);
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('Could not read this PDF (corrupt or password-protected?).');
    }
  }
  return parseText(bytes);
}
