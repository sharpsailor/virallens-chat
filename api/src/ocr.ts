import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Block } from './chunk.js';

// A bundled language file is needed where the home directory is read-only (serverless). Locally,
// LiteParse downloads it once by itself.
const bundled = fileURLToPath(new URL('../tessdata', import.meta.url));

/** Markdown from OCR -> blocks, all low confidence: OCR can misread digits. */
export function ocrBlocks(markdown: string): Block[] {
  return markdown
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter((t) => t && t !== '---' && !t.startsWith('!['))
    .map((t) => ({ kind: t.startsWith('|') ? 'table' : 'text', text: t, lowConfidence: true }));
}

const TIMEOUT_MS = 120_000; // one batch of pages; a run's budget plus this stays inside the 300 s limit

/**
 * Runs locally (Tesseract inside LiteParse): the file is never sent anywhere. Uploads are untrusted,
 * so OCR runs in a worker process that is killed at the deadline.
 */
export async function ocrPages(bytes: Uint8Array, pageNumbers: number[]): Promise<Map<number, Block[]>> {
  // loaded only for scanned pages: a native binary that fails to load must not stop the whole API
  const { LiteParse } = await import('@llamaindex/liteparse');
  const parser = new LiteParse({
    outputFormat: 'markdown',
    targetPages: pageNumbers.join(','),
    tessdataPath: existsSync(bundled) ? bundled : undefined,
    quiet: true,
    dpi: 150,
    poolSize: 1,
    parseTimeoutMs: TIMEOUT_MS,
  });
  try {
    const result = await parser.parse(Buffer.from(bytes));
    return new Map(result.pages.map((p) => [p.pageNum, ocrBlocks(p.markdown ?? p.text)]));
  } finally {
    parser.close();
  }
}
