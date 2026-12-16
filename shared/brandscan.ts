/* Brand from the print art, apart from how the page is read: finding the client's logo on rendered pages and the
   color the pieces use most. The server renders pages with poppler and the browser version with pdf.js; both
   pass pixels and text lines to the functions here. Both results are guesses, shown for a look.

   The logo is found by what it is on a mail piece, not by a file inside the PDF (a logo is as often vector art or
   outlined type as an image): a graphic that isn't ordinary text, of logo size, that sits with the client's name
   or return address, near the top of a piece, and that repeats from piece to piece. Photos, QR codes, barcodes,
   rules and form boxes are ruled out by their shape. A page on colored stock, a reversed (white) logo, or art with
   no such graphic gives no logo rather than a wrong one. */
import { contrast, toHex, type RGB } from "./color.ts";
import { trimCrop, type Box, type PageBoxes, type TextLine } from "./pdftext.ts";

export const BRAND_DPI = 100;   // analysis resolution: a 1.5 in logo is 150 px
export const BRAND_MAX_PAGES = 12;
const IN = BRAND_DPI;           // one inch, in analysis pixels

/* A page inside its trim, as pixels: rgb (3 bytes a pixel) from a PPM, rgba (4) from a canvas */
export interface Raster { w: number; h: number; px: Uint8Array | Uint8ClampedArray; bpp: 3 | 4 }
export interface Cand { page: number; box: Box; score: number; named: boolean; aspect: number; widthIn: number; why: string[]; colors: RGB[] }

/* The text layer's lines, placed on the analysis pixels of an unrotated page */
export function linesOnRaster(lines: TextLine[], b: PageBoxes): TextLine[] {
  const k = BRAND_DPI / 72, ox = b.trim.x0 - b.media.x0, oy = b.media.y1 - b.trim.y1;
  return lines.map((l) => ({ text: l.text, x0: (l.x0 - ox) * k, y0: (l.y0 - oy) * k, x1: (l.x1 - ox) * k, y1: (l.y1 - oy) * k }));
}

const sat = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2;
  return { s: mx === mn ? 0 : l > 0.5 ? (mx - mn) / (2 - mx - mn) : (mx - mn) / (mx + mn), l };
};
/* A color a brand could own: not a gray, not near white or black */
const brandable = (r: number, g: number, b: number) => { const { s, l } = sat(r, g, b); return s >= 0.25 && l >= 0.14 && l <= 0.8; };
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const bin5 = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

/* Flat colors, counted. Art prints a brand color as one exact value, so it piles into one bin; a photo spreads
   over hundreds. Ranking by the tallest bin finds the color the designer chose, not the most colorful photo. */
export class Tally {
  n = new Uint32Array(32768); r = new Float64Array(32768); g = new Float64Array(32768); b = new Float64Array(32768);
  total = 0;
  add(r: number, g: number, b: number) { const k = bin5(r, g, b); this.n[k]++; this.r[k] += r; this.g[k] += g; this.b[k] += b; }
  top(max: number, floor: number): { c: RGB; n: number }[] {
    const seeds: { c: RGB; n: number; sum: number }[] = [];
    const order = [...this.n.keys()].filter((k) => this.n[k] >= floor).sort((a, b) => this.n[b] - this.n[a]);
    for (const k of order) {
      const c: RGB = [Math.round(this.r[k] / this.n[k]), Math.round(this.g[k] / this.n[k]), Math.round(this.b[k] / this.n[k])];
      const hit = seeds.find((s) => dist(s.c, c) < 30);
      if (hit) hit.sum += this.n[k]; else seeds.push({ c, n: this.n[k], sum: this.n[k] });
    }
    return seeds.slice(0, max).map((s) => ({ c: s.c, n: s.sum }));
  }
}

function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const t = new Uint8Array(m.length), o = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (m[row + x]) last = x; if (x - last <= r) t[row + x] = 1; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (m[row + x]) last = x; if (last - x <= r) t[row + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (t[y * w + x]) last = y; if (y - last <= r) o[y * w + x] = 1; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) last = y; if (last - y <= r) o[y * w + x] = 1; }
  }
  return o;
}

const STOP = new Set(["the", "of", "for", "and", "a", "an", "inc", "in", "at"]);
export const nameWords = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w && !STOP.has(w));
const ADDRESS = /\b\d{5}(?:-\d{4})?\b|\bP\.?\s?O\.?\s+Box\b|\bwww\.|\.org\b|\(\d{3}\)\s?\d{3}|\b\d{3}[-.]\d{3}[-.]\d{4}\b/i;

/* Everything on one page that could be the logo */
export function logoCandidates(r: Raster, page: number, lines: TextLine[], org: string[], tally: Tally): { cands: Cand[]; whiteStock: boolean } {
  const { w, h, px, bpp } = r, N = w * h;
  /* paper: the most common color */
  const seen = new Map<number, number>();
  for (let i = 0; i < N; i += 7) { const k = bin5(px[i * bpp], px[i * bpp + 1], px[i * bpp + 2]); seen.set(k, (seen.get(k) || 0) + 1); }
  let paper = 0, most = 0;
  for (const [k, n] of seen) if (n > most) { most = n; paper = k; }
  const bg: RGB = [((paper >> 10) & 31) * 8 + 4, ((paper >> 5) & 31) * 8 + 4, (paper & 31) * 8 + 4];
  const whiteStock = Math.min(...bg) >= 236;

  const ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const R = px[i * bpp], G = px[i * bpp + 1], B = px[i * bpp + 2];
    if (Math.max(Math.abs(R - bg[0]), Math.abs(G - bg[1]), Math.abs(B - bg[2])) > 40) ink[i] = 1;
    if (brandable(R, G, B)) tally.add(R, G, B);
  }
  tally.total += N;

  /* graphics: ink that isn't the text layer's */
  const gink = ink.slice();
  for (const l of lines) {
    const x0 = Math.max(0, Math.floor(l.x0) - 1), x1 = Math.min(w - 1, Math.ceil(l.x1) + 1);
    const y0 = Math.max(0, Math.floor(l.y0) - 1), y1 = Math.min(h - 1, Math.ceil(l.y1) + 1);
    for (let y = y0; y <= y1; y++) gink.fill(0, y * w + x0, y * w + x1 + 1);
  }
  const grown = dilate(gink, w, h, 3);

  const isName = (l: TextLine) => {
    const ws = nameWords(l.text);
    return org.length > 0 && ws.length > 0 && ws.length <= org.length && ws.every((x) => org.includes(x)) && (ws.length >= 2 || ws[0] === org[0] || org.length === 1);
  };
  const names = lines.filter(isName);

  const cands: Cand[] = [];
  const stack = new Int32Array(N);
  for (let start = 0; start < N; start++) {
    if (!grown[start]) continue;
    /* flood one blob; its box is the real ink inside it */
    let sp = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
    stack[sp++] = start; grown[start] = 0;
    while (sp) {
      const i = stack[--sp], x = i % w, y = (i - x) / w;
      if (gink[i]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x > 0 && grown[i - 1]) { grown[i - 1] = 0; stack[sp++] = i - 1; }
      if (x < w - 1 && grown[i + 1]) { grown[i + 1] = 0; stack[sp++] = i + 1; }
      if (y > 0 && grown[i - w]) { grown[i - w] = 0; stack[sp++] = i - w; }
      if (y < h - 1 && grown[i + w]) { grown[i + w] = 0; stack[sp++] = i + w; }
    }
    if (x1 < 0) continue;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    /* logo size and shape: not a bullet, a rule, a full-width band or a page-size picture */
    if (bw < 0.22 * IN || bh < 0.2 * IN || bw > 4.2 * IN || bh > 2.2 * IN) continue;
    if (bw / bh > 9 || bw / bh < 0.4 || bw * bh > 0.2 * N) continue;
    const fill = n / (bw * bh);
    if (fill < 0.04) continue;

    /* what's in the box */
    let edge = 0, flips = 0, dark = 0;
    const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
    for (let y = y0; y <= y1; y++) {
      let was = 0;
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x, on = gink[i];
        if (on !== was) { flips++; was = on; }
        if (!on) continue;
        if (x - x0 < 3 || x1 - x < 3 || y - y0 < 3 || y1 - y < 3) edge++;
        const R = px[i * bpp], G = px[i * bpp + 1], B = px[i * bpp + 2];
        if (Math.max(R, G, B) < 90) dark++;
        const k = ((R >> 4) << 8) | ((G >> 4) << 4) | (B >> 4);
        const c = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        c.n++; c.r += R; c.g += G; c.b += B; bins.set(k, c);
      }
    }
    if (edge / n > 0.7) continue;                                              // a frame: a form box, a coupon border
    const shades = [...bins.values()].filter((c) => c.n >= n * 0.004).length;
    if (shades > 40 && fill > 0.75) continue;                                 // a photo
    const density = flips / (bw * bh);
    if (density > 0.2 && dark / n > 0.85) continue;                           // a QR code or a barcode

    /* the client's name set beside or under it is part of the lockup */
    const box: Box = { x0, y0, x1, y1 };
    const taken = new Set<TextLine>();
    for (let pass = 0; pass < 3; pass++) {
      for (const l of names) {
        if (taken.has(l)) continue;
        const cy = (l.y0 + l.y1) / 2, cx = (l.x0 + l.x1) / 2;
        const level = cy >= box.y0 - 0.1 * IN && cy <= box.y1 + 0.1 * IN;
        const right = level && l.x0 >= box.x1 - 4 && l.x0 - box.x1 <= 0.5 * IN;
        const left = level && l.x1 <= box.x0 + 4 && box.x0 - l.x1 <= 0.5 * IN;
        const below = l.y0 >= box.y1 - 4 && l.y0 - box.y1 <= 0.3 * IN && l.x0 < box.x1 && l.x1 > box.x0;
        const inside = cx >= box.x0 && cx <= box.x1 && cy >= box.y0 && cy <= box.y1;
        if (!right && !left && !below && !inside) continue;
        taken.add(l);
        box.x0 = Math.min(box.x0, l.x0); box.y0 = Math.min(box.y0, l.y0); box.x1 = Math.max(box.x1, l.x1); box.y1 = Math.max(box.y1, l.y1);
      }
    }
    const named = taken.size > 0;
    /* a return address right under or beside it */
    const byAddress = lines.some((l) => !taken.has(l) && ADDRESS.test(l.text) && (
      (l.y0 >= box.y1 - 4 && l.y0 - box.y1 <= 0.6 * IN && l.x0 < box.x1 + 0.3 * IN && l.x1 > box.x0 - 0.3 * IN) ||
      (l.x0 >= box.x1 - 4 && l.x0 - box.x1 <= 0.6 * IN && l.y0 < box.y1 + 0.2 * IN && l.y1 > box.y0 - 0.2 * IN)));
    const top = box.y0 < (h < 5 * IN ? 0.45 : 0.28) * h;
    const cxp = (box.x0 + box.x1) / 2;
    const leftish = box.x0 < 0.55 * w || Math.abs(cxp - w / 2) < 0.12 * w;
    const wide = bw / bh >= 2.2;
    const why: string[] = [];
    let score = 0;
    if (named) { score += 3; why.push("the client’s name is set with it"); }
    else if (wide) score += 1;
    if (byAddress) { score += 2; why.push("it sits by the return address"); }
    if (top) { score += 2; why.push("it’s at the top of the piece"); }
    if (leftish) score += 1;
    const colors = [...bins.values()].filter((c) => c.n >= n * 0.05).sort((a, b) => b.n - a.n)
      .map((c) => [Math.round(c.r / c.n), Math.round(c.g / c.n), Math.round(c.b / c.n)] as RGB).filter((c) => brandable(c[0], c[1], c[2]));
    cands.push({ page, box, score, named, aspect: (box.x1 - box.x0) / Math.max(1, box.y1 - box.y0), widthIn: (box.x1 - box.x0) / IN, why, colors });
  }
  return { cands, whiteStock };
}

/* The one to use, from every page's candidates. The same mark on another piece is the strongest sign of all. */
export function chooseLogo(all: Cand[]): Cand | null {
  for (const c of all) {
    const pages = new Set(all.filter((o) => o.page !== c.page && o.named === c.named && Math.abs(o.aspect - c.aspect) / c.aspect < 0.15).map((o) => o.page));
    if (pages.size) { c.score += Math.min(2, pages.size); c.why.push(`it repeats on ${pages.size === 1 ? "another piece" : `${pages.size} other pieces`}`); }
  }
  return all.filter((c) => c.score >= 5).sort((a, b) => b.score - a.score || b.widthIn - a.widthIn || a.page - b.page)[0] || null;
}
export const noLogoNote = (all: Cand[]) =>
  all.length ? "Nothing in the print art was clearly the logo." : "The print art has no graphic that could be the logo.";

/* The crop to render for the chosen logo: a resolution that makes it about 1,400 px wide, and its rectangle on
   the whole page (MediaBox, top-left origin) at that resolution */
export function logoCrop(best: Cand, b: PageBoxes): { res: number; x: number; y: number; w: number; h: number } {
  const pad = 0.06 * IN;
  const page = trimCrop(b, BRAND_DPI);
  const x0 = Math.max(0, best.box.x0 - pad), y0 = Math.max(0, best.box.y0 - pad);
  const x1 = Math.min(page.w, best.box.x1 + pad), y1 = Math.min(page.h, best.box.y1 + pad);
  const res = Math.round(Math.max(150, Math.min(600, 1400 / ((x1 - x0) / IN))));
  const k = res / BRAND_DPI, at = trimCrop(b, res);
  return { res, x: Math.round(at.x + x0 * k), y: Math.round(at.y + y0 * k), w: Math.round((x1 - x0) * k), h: Math.round((y1 - y0) * k) };
}

/* The flat colors the art uses most, and the one that can carry the Give button's white text: the logo's own
   color first, then the art's */
export function brandColors(tally: Tally, best: Cand | null): { colors: { hex: string; share: number }[]; primary: string | null } {
  const floor = Math.max(40, tally.total * 0.0004);
  const used = tally.top(5, floor);
  const colors = used.map((u) => ({ hex: toHex(u.c), share: Math.round((u.n / Math.max(1, tally.total)) * 10000) / 10000 }));
  const holds = (c: RGB) => contrast(c, [255, 255, 255]) >= 3;
  const fromLogo = best?.colors.find(holds);
  const pick = fromLogo
    ? used.find((u) => dist(u.c, fromLogo) < 45 && holds(u.c))?.c || fromLogo
    : used.find((u) => holds(u.c))?.c;
  return { colors, primary: pick ? toHex(pick) : null };
}
