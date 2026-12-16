/* The print PDF, read in the browser with pdf.js: each page inside its trim as a JPEG, the printed text, and
   the brand guess (logo crop and main color). The geometry, text layout and logo finding are the shared code the
   server uses; only the reading of the page differs (poppler there, pdf.js here). */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PdfBrand, PdfBrandReq, PdfPage, PdfResult } from "../../shared/api.ts";
import { BRAND_DPI, BRAND_MAX_PAGES, Tally, brandColors, chooseLogo, linesOnRaster, logoCandidates, logoCrop, nameWords, noLogoNote,
  type Cand, type Raster } from "../../shared/brandscan.ts";
import { guessOrg } from "../../shared/extract.ts";
import { HttpError, baseName, cleanRel } from "../../shared/files.ts";
import type { JobCtx } from "../../shared/jobs.ts";
import { blocksFromRuns, pageText, runsFromItems, trimCrop, trimInches, vocabOf, type Box, type PageBoxes, type TextBlocks, type TextRun } from "../../shared/pdftext.ts";
import { marksNote, pageBoxes, trimLabel } from "../../shared/trimmarks.ts";
import { canvasOf, ctx2d, release, toBlob } from "./media.ts";
import { BASE, inProject, writeAsset } from "./projects.ts";
import { vfs } from "./vfs.ts";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const DATA = `${BASE}pdfjs/`;
const r2 = (n: number) => Math.round(n * 100) / 100;

async function sourcePdf(slug: string, source: unknown): Promise<{ rel: string; blob: Blob }> {
  const rel = cleanRel(source);
  const blob = await vfs.blob(inProject(slug, rel));
  if (!blob || !/\.pdf$/i.test(rel)) throw new HttpError(404, `No PDF “${rel}” in the project.`);
  return { rel, blob };
}

async function open(blob: Blob): Promise<PDFDocumentProxy> {
  try {
    return await pdfjs.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      cMapUrl: `${DATA}cmaps/`, cMapPacked: true, standardFontDataUrl: `${DATA}standard_fonts/`, wasmUrl: `${DATA}wasm/`, iccUrl: `${DATA}iccs/`,
    }).promise;
  } catch (e) {
    if ((e as Error)?.name === "PasswordException") throw new Error("This PDF is locked with a password. Export it again without one.");
    throw new Error(`The PDF couldn’t be read: ${(e as Error).message}`);
  }
}

/* pdf.js draws the page's visible box and doesn't say where the trim is, so pdf-lib reads the TrimBox. When it
   can't, the page's crop marks are looked for, and failing those the page is used whole. */
async function trimBoxes(blob: Blob): Promise<(Box | null)[]> {
  if (blob.size > 300e6) return [];
  try {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
    return doc.getPages().map((p) => {
      try {
        const t = p.getTrimBox();
        const box = { x0: Math.min(t.x, t.x + t.width), y0: Math.min(t.y, t.y + t.height), x1: Math.max(t.x, t.x + t.width), y1: Math.max(t.y, t.y + t.height) };
        return box.x1 - box.x0 > 1 && box.y1 - box.y0 > 1 ? box : null;
      } catch { return null; }
    });
  } catch (e) {
    console.warn(`[instagive] TrimBox not read: ${(e as Error).message}`);
    return [];
  }
}

interface Page { b: PageBoxes; page: PDFPageProxy }

/* Where a file's pages are cut, by the file: the import and the logo finder read the same PDF in turn */
const boxMemo = new Map<string, Map<number, PageBoxes>>();

/* Where each page is cut: its TrimBox when the file has one inside the page, else its crop marks, else the whole
   page. For the marks the page is drawn small and whole (shared/trimmarks.ts). */
async function readPages(blob: Blob, doc: PDFDocumentProxy, max = Infinity): Promise<Page[]> {
  const key = `${doc.fingerprints[0]}/${doc.numPages}/${blob.size}`;
  let memo = boxMemo.get(key);
  if (!memo) {
    boxMemo.set(key, (memo = new Map()));
    for (const k of boxMemo.keys()) { if (boxMemo.size <= 6) break; boxMemo.delete(k); }
  }
  let trims: (Box | null)[] | null = null;
  const out: Page[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, max); n++) {
    const page = await doc.getPage(n);
    let b = memo.get(n);
    if (!b) {
      trims ??= await trimBoxes(blob);
      const [x0, y0, x1, y1] = page.view;
      const media: Box = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
      b = await pageBoxes(n, media, trims[n - 1], page.rotate, async (whole, dpi) => {
        const canvas = await draw(page, dpi, trimCrop(whole, dpi));
        const img = ctx2d(canvas, true).getImageData(0, 0, canvas.width, canvas.height);
        release(canvas);
        return { w: img.width, h: img.height, px: img.data, bpp: 4 };
      });
      memo.set(n, b);
    }
    out.push({ b: structuredClone(b), page });
  }
  if (!out.length) throw new Error("The PDF has no pages.");
  return out;
}

/* A rectangle of the page (pixels at `dpi`, as trimCrop gives them), drawn at `zoom` times that size */
async function draw(page: PDFPageProxy, dpi: number, c: { x: number; y: number; w: number; h: number }, zoom = 1, outW?: number, outH?: number): Promise<HTMLCanvasElement> {
  const W = outW ?? Math.round(c.w * zoom), H = outH ?? Math.round(c.h * zoom);
  if (W < 1 || H < 1) throw new Error("The page has no size.");
  if (W * H > 60e6) throw new Error("The page is too large to draw in a browser.");
  const canvas = canvasOf(W, H);
  const viewport = page.getViewport({ scale: (dpi / 72) * zoom, offsetX: -c.x * zoom, offsetY: -c.y * zoom });
  await page.render({ canvas, viewport, background: "#FFFFFF" }).promise;
  return canvas;
}

/* The page's text as runs on baselines, in points from the top left of the drawn page */
async function runs(page: PDFPageProxy): Promise<TextRun[]> {
  try {
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    return runsFromItems(tc.items, tc.styles, vp.transform);
  } catch (e) {
    console.warn(`[instagive] page text: ${(e as Error).message}`);
    return [];
  }
}
/* Every page's text, laid out as lines and blocks */
async function allBlocks(pages: Page[]): Promise<Map<number, TextBlocks>> {
  const read: TextRun[][] = [];
  for (const { page } of pages) read.push(await runs(page));
  const vocab = vocabOf(read);
  return new Map(pages.map(({ b }, i) => [b.page, blocksFromRuns(read[i], vocab)]));
}

/* ---------- pages to JPEG ---------- */

export const PDF_READ = "Read page boxes";
const PDF_TEXT = "Read printed text";
export const PDF_DONE = "Done";
const pageLabel = (n: number) => `Render page ${n} at 300 dpi`;

export async function processPdf(slug: string, source: string, ctx: JobCtx): Promise<PdfResult> {
  const { rel: src, blob } = await sourcePdf(slug, source);
  ctx.start(PDF_READ);
  const doc = await open(blob);
  try {
    const pages = await readPages(blob, doc);
    ctx.setSteps([...pages.map((p) => pageLabel(p.b.page)), PDF_TEXT, PDF_DONE]);
    for (const { b } of pages) {
      const t = trimInches(b);
      ctx.log(`Page ${b.page}: page box ${r2(b.media.x0)} ${r2(b.media.y0)} ${r2(b.media.x1)} ${r2(b.media.y1)}, ${trimLabel(b)} ${r2(b.trim.x0)} ${r2(b.trim.y0)} ${r2(b.trim.x1)} ${r2(b.trim.y1)} (${t.w}×${t.h} in)${b.rot ? `, rotated ${b.rot}°` : ""}`);
    }
    ctx.done(PDF_READ, `${pages.length} page${pages.length === 1 ? "" : "s"}${marksNote(pages.map((p) => p.b))}`);

    const pdfBase = baseName(src);
    const out: PdfPage[] = [];
    for (const { b, page } of pages) {
      const label = pageLabel(b.page);
      ctx.start(label);
      const c = trimCrop(b);
      /* the server renders at 300 dpi and then fits the picture to 2000 px wide; here it's drawn at that size */
      const W = Math.min(2000, c.w), k = W / c.w;
      const H = k < 1 ? Math.max(2, Math.round((c.h * k) / 2) * 2) : c.h;
      const canvas = await draw(page, 300, c, k, W, H);
      ctx.progress(0.7);
      const jpeg = await toBlob(canvas, "image/jpeg", 0.92);
      release(canvas);
      const rel = `assets/mailer/${pdfBase}-p${b.page}.jpg`;
      await writeAsset(slug, rel, jpeg, { original: src });
      const { w, h } = trimInches(b);
      out.push({ page: b.page, img: rel, pxW: W, pxH: H, w, h, text: "", heads: [] });
      ctx.done(label, `${c.w}×${c.h} px crop → ${W}×${H} (${w}×${h} in)`);
      page.cleanup();
    }
    ctx.start(PDF_TEXT);
    const text = await allBlocks(pages);
    for (const { b } of pages) {
      const o = out.find((x) => x.page === b.page);
      if (o) Object.assign(o, pageText(text.get(b.page) || [], b));
    }
    const words = out.reduce((n, o) => n + (o.text.match(/\S+/g)?.length || 0), 0);
    ctx.done(PDF_TEXT, words ? `${words} words` : "No text layer (outlined type). Write alt text by hand.");
    ctx.done(PDF_DONE, `${out.length} JPEG${out.length === 1 ? "" : "s"} in assets/mailer`);
    return { pages: out };
  } finally {
    void doc.loadingTask.destroy();
  }
}

/* ---------- brand from the print art ---------- */

export async function pdfBrand(slug: string, body: PdfBrandReq): Promise<PdfBrand> {
  const { rel: src, blob } = await sourcePdf(slug, body?.source);
  const doc = await open(blob);
  try {
    const pages = await readPages(blob, doc, BRAND_MAX_PAGES);
    const text = await allBlocks(pages);
    for (const { b } of pages) if (b.rot) text.delete(b.page); // placed on the unrotated page only
    const lines = (n: number, b: PageBoxes) => linesOnRaster((text.get(n) || []).flat(), b);
    const allText = pages.map(({ b }) => (text.get(b.page) || []).flat().map((l) => l.text).join("\n"));
    const org = nameWords((typeof body.org === "string" && body.org.trim()) || guessOrg(allText) || "");

    const tally = new Tally();
    const all: Cand[] = [];
    for (const { b, page } of pages) {
      let r: Raster;
      try {
        const canvas = await draw(page, BRAND_DPI, trimCrop(b, BRAND_DPI));
        const img = ctx2d(canvas, true).getImageData(0, 0, canvas.width, canvas.height);
        r = { w: img.width, h: img.height, px: img.data, bpp: 4 };
        release(canvas);
      } catch (e) { console.warn(`[instagive] page ${b.page}: ${(e as Error).message}`); continue; }
      const got = logoCandidates(r, b.page, b.rot ? [] : lines(b.page, b), org, tally);
      /* a crop from colored stock would carry a patch of the stock with it */
      if (!b.rot && got.whiteStock) all.push(...got.cands);
    }

    const best = chooseLogo(all);
    const out: PdfBrand = { logo: null, colors: [], primary: null, note: null };
    if (best) {
      const at = pages.find((p) => p.b.page === best.page)!;
      const c = logoCrop(best, at.b);
      const canvas = await draw(at.page, c.res, c);
      const png = await toBlob(canvas, "image/png");
      release(canvas);
      const stamp = (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).slice(-5);
      const asset = await writeAsset(slug, `uploads/print/${baseName(src)}-logo-${stamp}.png`, png, { original: src });
      out.logo = { file: asset.path, w: asset.w || 0, h: asset.h || 0, page: best.page, why: best.why.join(", "), asset };
    } else {
      out.note = noLogoNote(all);
    }
    Object.assign(out, brandColors(tally, best));
    return out;
  } finally {
    void doc.loadingTask.destroy();
  }
}
