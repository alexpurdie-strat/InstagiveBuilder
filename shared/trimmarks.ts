/* Where a print PDF is to be cut, when the file doesn't say.

   A print-ready file is larger than the piece: the art runs past the cut (the bleed), and the printer's marks sit
   outside that. Most such files also say where the cut is, in the page's TrimBox. A file that was printed to PDF,
   flattened, or made by a tool that doesn't write the boxes keeps the marks and loses the box, and its pages
   would come in with the marks, the color bars and the bleed still on them.

   So the cut is read from the marks. A crop mark is a short thin line that stands alone outside the piece and
   points at one of its corners: each corner has one across and one down, and both start the same small step away
   from it. Three corners that agree on one rectangle are the cut. Rules, borders, underlines, type, the dashes
   of a coupon and the corner brackets of a frame don't pass: they are too long, or have neighbors, or point
   inward, or meet at the corner, or have more of the same after them. When nothing passes the page is used whole.

   Both versions of the builder draw the page small and whole (poppler in the local one, pdf.js in the browser)
   and hand the pixels to pageBoxes, which is the one place the order is decided: TrimBox, then marks, then the
   whole page. */
import type { Box, PageBoxes } from "./pdftext.ts";

export const MARK_DPI = 144;      // hairline marks are one pixel here; a position is good to a quarter point
const MARK_MAX_PX = 6e6;

/* Pixels of the whole page as it is seen (rotation applied): gray (1 byte a pixel), rgb (3) or rgba (4) */
export interface Pixels { w: number; h: number; px: ArrayLike<number>; bpp: 1 | 3 | 4 }
export interface Rect { x0: number; y0: number; x1: number; y1: number }
export interface MarksFound extends Rect { corners: number }

/* The resolution to draw a page at for the search: MARK_DPI, less for a very large sheet */
export function markDpi(b: PageBoxes): number {
  const sqIn = ((b.media.x1 - b.media.x0) / 72) * ((b.media.y1 - b.media.y0) / 72);
  return Math.max(72, Math.min(MARK_DPI, Math.floor(Math.sqrt(MARK_MAX_PX / Math.max(sqIn, 1)))));
}

/* A TrimBox that says something: inside the page and smaller than it. A file with no TrimBox reports the page
   itself, and one that misses the page is no use. */
export function realTrim(media: Box, trim: Box | null | undefined): Box | null {
  if (!trim) return null;
  const t = { x0: Math.max(trim.x0, media.x0), y0: Math.max(trim.y0, media.y0), x1: Math.min(trim.x1, media.x1), y1: Math.min(trim.y1, media.y1) };
  if (t.x1 - t.x0 <= 1 || t.y1 - t.y0 <= 1) return null;
  const inset = Math.max(t.x0 - media.x0, t.y0 - media.y0, media.x1 - t.x1, media.y1 - t.y1);
  return inset > 1 ? trim : null;
}

/* A thin line: `at` is its middle across, t0..t1 the rows (or columns) of pixels it covers, a..b its ends along */
interface Seg { at: number; t0: number; t1: number; a: number; b: number }
interface Corner { x: number; y: number }

/* Short thin lines that stand alone, in one direction. The ink is read through `get(along, across)`, so the same
   code finds lines across the page (along = x) and lines down it (along = y). */
function thinLines(get: (i: number, j: number) => number, len: number, depth: number, minLen: number, maxLen: number, maxThick: number, clear: number): Seg[] {
  /* part of a stroke no thicker than maxThick */
  const thin = (i: number, j: number): boolean => {
    let n = 1;
    for (let k = j - 1; k >= 0 && get(i, k); k--) if (++n > maxThick) return false;
    for (let k = j + 1; k < depth && get(i, k); k++) if (++n > maxThick) return false;
    return true;
  };
  type Open = { t0: number; t1: number; a: number; b: number };
  const done: Open[] = [];
  let open: Open[] = [];
  for (let j = 0; j < depth; j++) {
    const next: Open[] = [];
    let i = 0;
    while (i < len) {
      if (!get(i, j) || !thin(i, j)) { i++; continue; }
      const a = i;
      while (i < len && get(i, j) && thin(i, j)) i++;
      if (i - a < minLen) continue;
      /* the row above may be the same stroke */
      const s = open.find((q) => Math.min(q.b, i) - Math.max(q.a, a) >= minLen / 2);
      if (s) { s.t1 = j; s.a = Math.min(s.a, a); s.b = Math.max(s.b, i); if (!next.includes(s)) next.push(s); }
      else { const q = { t0: j, t1: j, a, b: i }; next.push(q); done.push(q); }
    }
    open = next;
  }
  const out: Seg[] = [];
  for (const s of done) {
    if (s.b - s.a > maxLen || s.t1 - s.t0 + 1 > maxThick) continue;
    /* nothing printed beside it, along its whole length */
    let alone = true;
    for (let d = 1; d <= clear && alone; d++) {
      for (const j of [s.t0 - d, s.t1 + d]) {
        if (j < 0 || j >= depth) continue;
        for (let i = s.a; i < s.b; i++) if (get(i, j)) { alone = false; break; }
        if (!alone) break;
      }
    }
    if (alone) out.push({ at: (s.t0 + s.t1 + 1) / 2, t0: s.t0, t1: s.t1, a: s.a, b: s.b });
  }
  return out;
}

/* The cut, in pixels of the picture, from crop marks at three or four of its corners; null when there are none */
export function findCropMarks(r: Pixels, dpi = MARK_DPI): MarksFound | null {
  const { w, h, px, bpp } = r;
  if (w < 40 || h < 40 || px.length < w * h * bpp) return null;
  const pt = dpi / 72;
  const ink = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += bpp) {
    const l = bpp === 1 ? px[p] : (px[p] * 299 + px[p + 1] * 587 + px[p + 2] * 114) / 1000;
    ink[i] = l < 160 ? 1 : 0;
  }
  const minLen = Math.round(5 * pt), maxLen = Math.round(90 * pt), maxThick = Math.max(2, Math.round(2.5 * pt)), clear = Math.max(2, Math.round(3 * pt));
  const across = thinLines((x, y) => ink[y * w + x], w, h, minLen, maxLen, maxThick, clear);   // at = y
  const down = thinLines((y, x) => ink[y * w + x], h, w, minLen, maxLen, maxThick, clear);     // at = x
  if (across.length < 3 || down.length < 3 || across.length * down.length > 4e6) return null;

  /* A mark is the last thing on its line: past its outer end the paper is bare. A dash of a dashed rule has the
     next dash there. */
  const beyond = Math.round(12 * pt);
  const bare = (x0: number, x1: number, y0: number, y1: number): boolean => {
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) if (ink[y * w + x]) return false;
    return true;
  };
  const endsLeft = (a: Seg) => bare(a.a - beyond, a.a, a.t0, a.t1 + 1), endsRight = (a: Seg) => bare(a.b, a.b + beyond, a.t0, a.t1 + 1);
  const endsUp = (d: Seg) => bare(d.t0, d.t1 + 1, d.a - beyond, d.a), endsDown = (d: Seg) => bare(d.t0, d.t1 + 1, d.b, d.b + beyond);

  /* corners: a line across and a line down that stop the same small step short of the point they both aim at,
     and lie outside it */
  const gMin = 1.5 * pt, gMax = 40 * pt, gSame = 4.5 * pt;
  const ok = (gh: number, gv: number) => gh >= gMin && gv >= gMin && gh <= gMax && gv <= gMax && Math.abs(gh - gv) <= gSame;
  const tl: Corner[] = [], tr: Corner[] = [], bl: Corner[] = [], br: Corner[] = [];
  for (const a of across) {
    for (const d of down) {
      const x = d.at, y = a.at;
      const left = x - a.b, right = a.a - x, above = y - d.b, below = d.a - y;
      if (ok(left, above) && endsLeft(a) && endsUp(d)) tl.push({ x, y });
      if (ok(right, above) && endsRight(a) && endsUp(d)) tr.push({ x, y });
      if (ok(left, below) && endsLeft(a) && endsDown(d)) bl.push({ x, y });
      if (ok(right, below) && endsRight(a) && endsDown(d)) br.push({ x, y });
    }
  }
  /* the piece is most of the sheet: at least an inch each way, with no more than two and a half inches around it */
  const tol = 1.5 * pt, minSide = 72 * pt, maxMargin = 180 * pt;
  const near = (list: Corner[], x: number, y: number) => list.some((c) => Math.abs(c.x - x) <= tol && Math.abs(c.y - y) <= tol);
  const found: MarksFound[] = [];
  const add = (x0: number, y0: number, x1: number, y1: number, n: number) => {
    if (x1 - x0 < minSide || y1 - y0 < minSide) return;
    if (Math.max(x0, y0, w - x1, h - y1) > maxMargin) return;
    const same = found.find((f) => Math.abs(f.x0 - x0) <= tol && Math.abs(f.y0 - y0) <= tol && Math.abs(f.x1 - x1) <= tol && Math.abs(f.y1 - y1) <= tol);
    if (same) { if (n > same.corners) Object.assign(same, { x0, y0, x1, y1, corners: n }); }
    else found.push({ x0, y0, x1, y1, corners: n });
  };
  /* any three corners hold one of the two diagonals */
  for (const p of tl) for (const q of br) {
    const n = 2 + (near(tr, q.x, p.y) ? 1 : 0) + (near(bl, p.x, q.y) ? 1 : 0);
    if (n >= 3) add(p.x, p.y, q.x, q.y, n);
  }
  for (const p of tr) for (const q of bl) {
    const n = 2 + (near(tl, q.x, p.y) ? 1 : 0) + (near(br, p.x, q.y) ? 1 : 0);
    if (n >= 3) add(q.x, p.y, p.x, q.y, n);
  }
  if (!found.length) return null;
  /* bleed marks make a second, larger rectangle around the cut: the cut is the one inside. Rectangles that
     aren't one inside the other are some other drawing (several pieces on a sheet, say), and are left alone. */
  found.sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0));
  const best = found[0];
  const holds = (o: MarksFound) => o.x0 <= best.x0 + tol && o.y0 <= best.y0 + tol && o.x1 >= best.x1 - tol && o.y1 >= best.y1 - tol;
  return found.every(holds) ? best : null;
}

/* A rectangle of the drawn page (pixels at `dpi`, as trimCrop gives them) as a box of the PDF: trimCrop, backwards */
export function boxFromCrop(b: PageBoxes, c: Rect, dpi: number): Box {
  const k = dpi / 72, m = b.media;
  const W = (m.x1 - m.x0) * k, H = (m.y1 - m.y0) * k;
  const cw = c.x1 - c.x0, ch = c.y1 - c.y0;
  let ux = c.x0, uy = c.y0, uw = cw, uh = ch;
  if (b.rot === 90) { ux = c.y0; uy = H - c.x0 - cw; uw = ch; uh = cw; }
  else if (b.rot === 180) { ux = W - c.x0 - cw; uy = H - c.y0 - ch; }
  else if (b.rot === 270) { ux = W - c.y0 - ch; uy = c.x0; uw = ch; uh = cw; }
  const x0 = m.x0 + ux / k, y1 = m.y1 - uy / k;
  return { x0, y0: y1 - uh / k, x1: x0 + uw / k, y1 };
}

/* Pieces are cut to sixteenths of an inch far more often than not: a side that measures within three quarters
   of a point of one is set to it, about its middle, so a 9.5 inch envelope doesn't come out as 9.494. */
function tidy(box: Box): Box {
  const side = (a: number, b: number): [number, number] => {
    const len = b - a, nice = Math.round(len / 4.5) * 4.5, d = Math.abs(len - nice) <= 0.75 ? (nice - len) / 2 : 0;
    return [Math.round((a - d) * 100) / 100, Math.round((b + d) * 100) / 100];
  };
  const [x0, x1] = side(box.x0, box.x1), [y0, y1] = side(box.y0, box.y1);
  return { x0, y0, x1, y1 };
}

/* The trim of a page from a picture of the whole of it, drawn at `dpi` with its rotation applied; null when the
   page has no crop marks */
export function trimFromMarks(b: PageBoxes, r: Pixels, dpi: number): Box | null {
  const m = findCropMarks(r, dpi);
  if (!m) return null;
  /* the picture's own size says how it was scaled: renderers round the page to whole pixels */
  const swap = b.rot === 90 || b.rot === 270;
  const pw = (swap ? b.media.y1 - b.media.y0 : b.media.x1 - b.media.x0), ph = (swap ? b.media.x1 - b.media.x0 : b.media.y1 - b.media.y0);
  const kx = (pw * dpi) / 72 / r.w, ky = (ph * dpi) / 72 / r.h;
  const box = tidy(boxFromCrop(b, { x0: m.x0 * kx, y0: m.y0 * ky, x1: m.x1 * kx, y1: m.y1 * ky }, dpi));
  const media = b.media;
  if (box.x0 < media.x0 - 0.5 || box.y0 < media.y0 - 0.5 || box.x1 > media.x1 + 0.5 || box.y1 > media.y1 + 0.5) return null;
  return box;
}

/* Where a page is cut: its TrimBox when the file has one inside the page, else its crop marks, else the whole
   page. `whole` gives a picture of the whole page at a resolution, however this build draws pages; it is only
   asked for when the file doesn't say where the cut is. */
export async function pageBoxes(page: number, media: Box, trimBox: Box | null | undefined, rot: number, whole: (b: PageBoxes, dpi: number) => Promise<Pixels>): Promise<PageBoxes> {
  const trim = realTrim(media, trimBox);
  const b: PageBoxes = { page, media, trim: trim || media, rot: ((rot % 360) + 360) % 360, cut: trim ? "box" : "page" };
  if (trim) return b;
  try {
    const dpi = markDpi(b);
    const marks = trimFromMarks(b, await whole(b, dpi), dpi);
    if (marks) { b.trim = marks; b.cut = "marks"; }
  } catch (e) {
    console.warn(`[instagive] crop marks, page ${page}: ${(e as Error).message}`);
  }
  return b;
}

/* How the import's log names a page's trim, and what its first step says when pages were cut at their marks
   (nothing when none were) */
export const trimLabel = (p: PageBoxes): string => (p.cut === "marks" ? "no TrimBox, cut at the crop marks" : p.cut === "page" ? "no TrimBox or crop marks, whole page" : "TrimBox");
export function marksNote(pages: PageBoxes[]): string {
  const n = pages.filter((p) => p.cut === "marks").length;
  return !n ? "" : n === pages.length ? ", cropped to the crop marks" : `, ${n} cropped to the crop marks`;
}
