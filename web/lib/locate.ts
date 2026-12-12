// Finds a cited quote in the original document. Compared on letters and digits only: the stored passage
// differs from the file in spacing, line breaks and table pipes.
const words = (s: string) => s.match(/[\p{L}\p{N}]+/gu) ?? [];
const squash = (s: string) => words(s).join('').toLowerCase();
const MIN_LENGTH = 3;

/** For a PDF page's text pieces: every place the quote occurs, as the indexes of the pieces it covers. */
export function locateInPieces(pieces: string[], quote: string): number[][] {
  const needle = squash(quote);
  if (needle.length < MIN_LENGTH) return [];
  const owner: number[] = [];
  let text = '';
  pieces.forEach((piece, i) => {
    const s = squash(piece);
    text += s;
    for (let k = 0; k < s.length; k++) owner.push(i);
  });
  const found: number[][] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    found.push([...new Set(owner.slice(at, at + needle.length))]);
  }
  return found;
}

/** For a plain-text file: [start, end) of the first occurrence. */
export function locateInText(text: string, quote: string): [number, number] | null {
  const parts = words(quote);
  if (parts.join('').length < MIN_LENGTH) return null;
  const match = new RegExp(parts.join('[^\\p{L}\\p{N}]+'), 'iu').exec(text);
  return match ? [match.index, match.index + match[0].length] : null;
}
