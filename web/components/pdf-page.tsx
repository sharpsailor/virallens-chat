'use client';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { locateInPieces } from '@/lib/locate';
import Icon from './icons';

type Box = { left: number; top: number; width: number; height: number };

/** One page of a PDF, drawn here (not by the browser's viewer) so the quoted line can be highlighted. */
export default function PdfPage({ url, page, quote }: { url: string; page: number; quote: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [number, setNumber] = useState(page);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [matches, setMatches] = useState<number>();
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const first = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let task: { destroy: () => Promise<void> } | undefined;
    let live = true;
    (async () => {
      const pdfjs = await import('pdfjs-dist'); // browser only, and only when a source is opened
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      const loading = pdfjs.getDocument({ url });
      task = loading;
      const doc = await loading.promise;
      if (live) setPdf(doc);
    })().catch(() => live && setError('Could not open this page.'));
    return () => {
      live = false;
      task?.destroy();
    };
  }, [url]);

  useEffect(() => {
    if (!pdf) return;
    let live = true;
    let drawing: RenderTask | undefined;
    setMatches(undefined);
    setBoxes([]);
    (async () => {
      const p = await pdf.getPage(Math.min(number, pdf.numPages));
      const viewport = p.getViewport({ scale: 1.5 });
      const el = canvas.current!;
      if (!live) return;
      el.width = viewport.width;
      el.height = viewport.height;
      drawing = p.render({ canvas: el, viewport });
      await drawing.promise;
      const items = (await p.getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim() ? [i] : []));
      const found = number === page ? locateInPieces(items.map((i) => i.str), quote) : [];
      if (!live) return;
      // boxes as percentages of the page, so they stay put when the canvas is scaled down
      setBoxes(
        found.flat().map((index) => {
          const { transform, width, height } = items[index];
          const [x, y] = [transform[4], transform[5]];
          const h = height || 10;
          const [x1, y1] = viewport.convertToViewportPoint(x, y - h * 0.25);
          const [x2, y2] = viewport.convertToViewportPoint(x + width, y + h);
          return {
            left: (Math.min(x1, x2) / viewport.width) * 100,
            top: (Math.min(y1, y2) / viewport.height) * 100,
            width: (Math.abs(x2 - x1) / viewport.width) * 100,
            height: (Math.abs(y2 - y1) / viewport.height) * 100,
          };
        }),
      );
      setMatches(found.length);
    })().catch((e) => live && e?.name !== 'RenderingCancelledException' && setError('Could not draw this page.'));
    return () => {
      live = false;
      drawing?.cancel();
    };
  }, [pdf, number, page, quote]);

  useEffect(() => {
    first.current?.scrollIntoView({ block: 'center' });
  }, [boxes]);

  if (error) return <p role="alert" className="p-4 text-danger">{error}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-1 text-sm text-muted">
        <span className="flex items-center gap-1">
          <button className="icon-btn disabled:opacity-30" aria-label="Previous page" title="Previous page" disabled={!pdf || number <= 1} onClick={() => setNumber(number - 1)}>
            <Icon name="chevronLeft" />
          </button>
          Page {number}
          {pdf && ` of ${pdf.numPages}`}
          <button className="icon-btn disabled:opacity-30" aria-label="Next page" title="Next page" disabled={!pdf || number >= pdf.numPages} onClick={() => setNumber(number + 1)}>
            <Icon name="chevronRight" />
          </button>
        </span>
        <span aria-live="polite">
          {matches === undefined
            ? 'Finding the quoted line…'
            : number !== page
              ? <button className="underline underline-offset-4" onClick={() => setNumber(page)}>Back to the quoted page</button>
              : matches === 0
                ? 'This is the cited page. The exact line could not be marked (a scanned page, for example).'
                : matches === 1
                  ? 'The quoted line is highlighted.'
                  : `This text appears ${matches} times on this page. All are highlighted; check the heading above each.`}
        </span>
      </div>
      <div className="flex-1 overflow-auto bg-paper p-4">
        <div className="relative mx-auto max-w-full" style={{ width: 'fit-content' }}>
          <canvas ref={canvas} className="block h-auto max-w-full bg-white shadow" />
          {boxes.map((b, i) => (
            <div
              key={i}
              ref={i === 0 ? first : undefined}
              aria-hidden
              className="pointer-events-none absolute bg-mark mix-blend-multiply"
              style={{ left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, height: `${b.height}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
