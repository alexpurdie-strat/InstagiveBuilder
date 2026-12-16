/* The sample mailer (examples/sample-mailer), read the way the browser version reads a print PDF: pdf.js for the
   text and the page boxes, and, where a canvas is installed, for the pictures the logo finder looks at. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blocksFromRuns, pageText, runsFromItems, vocabOf, type PageBoxes, type TextBlocks, type TextRun } from "../shared/pdftext.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SAMPLE = path.join(ROOT, "examples/sample-mailer");
export const SAMPLE_PDF = path.join(SAMPLE, "hollowbrook-year-end-2026.pdf");

export interface SamplePage { boxes: PageBoxes; runs: TextRun[]; blocks: TextBlocks; text: string; heads: string[]; page: any }
export interface Sample { doc: any; pages: SamplePage[] }

let cached: Promise<Sample> | null = null;
export function readSample(): Promise<Sample> {
  cached ??= (async () => {
    const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(SAMPLE_PDF)), useSystemFonts: false, verbosity: 0 }).promise;
    const raw: { boxes: PageBoxes; runs: TextRun[]; page: any }[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const [x0, y0, x1, y1] = page.view as number[];
      const tc = await page.getTextContent();
      /* the sample's pages are cut to size, so the trim is the page */
      const box = { x0, y0, x1, y1 };
      raw.push({ boxes: { page: n, media: box, trim: box, rot: page.rotate }, runs: runsFromItems(tc.items, tc.styles, page.getViewport({ scale: 1 }).transform), page });
    }
    const vocab = vocabOf(raw.map((p) => p.runs));
    const pages = raw.map((p) => { const blocks = blocksFromRuns(p.runs, vocab); return { ...p, blocks, ...pageText(blocks, p.boxes) }; });
    return { doc, pages };
  })();
  return cached;
}
