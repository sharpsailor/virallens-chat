// Build step on the host: the OCR language data is too big to commit and cannot be fetched at run time.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';

const URL = 'https://github.com/tesseract-ocr/tessdata_best/raw/main/eng.traineddata';
const res = await fetch(URL);
if (!res.ok) throw new Error(`tessdata download failed: ${res.status}`);
const data = Buffer.from(await res.arrayBuffer());
mkdirSync('tessdata', { recursive: true });
writeFileSync('tessdata/eng.traineddata', data);
console.log(`tessdata: ${data.length} bytes, sha256 ${createHash('sha256').update(data).digest('hex').slice(0, 16)}`);
