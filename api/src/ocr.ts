import { LiteParse } from '@llamaindex/liteparse';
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

/** Runs locally (Tesseract inside LiteParse): the file never leaves this process. */
export async function ocrPages(bytes: Uint8Array, pageNumbers: number[]): Promise<Map<number, Block[]>> {
  const parser = new LiteParse({
    outputFormat: 'markdown',
    targetPages: pageNumbers.join(','),
    tessdataPath: existsSync(bundled) ? bundled : undefined,
    quiet: true,
  });
  const result = await parser.parse(Buffer.from(bytes));
  return new Map(result.pages.map((p) => [p.pageNum, ocrBlocks(p.markdown ?? p.text)]));
}
