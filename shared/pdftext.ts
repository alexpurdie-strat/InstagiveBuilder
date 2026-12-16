/* Print PDF geometry and text, apart from how the page is read. The server gets boxes and text from poppler, the
   browser version from pdf.js; both hand the same shapes to the functions here.

   Coordinates: boxes are PDF points with the origin at the bottom left. Text lines are points too, measured from
   the top left of the MediaBox, which is how the page is drawn. */
import { decodeEntities } from "./extract.ts";

export interface Box { x0: number; y0: number; x1: number; y1: number }
/* trim is where the piece is cut. `cut` says how it was found: the file's own TrimBox, its crop marks
   (shared/trimmarks.ts), or neither, in which case the trim is the whole page. */
export interface PageBoxes { page: number; media: Box; trim: Box; rot: number; cut?: "box" | "marks" | "page" }
export interface TextLine extends Box { text: string }
/* One page: blocks of lines, in reading order */
export type TextBlocks = TextLine[][];

/* The trim as a pixel crop of the rendered page (origin top-left, MediaBox, page rotation applied) */
export function trimCrop(b: PageBoxes, dpi = 300): { x: number; y: number; w: number; h: number } {
  const k = dpi / 72;
  // clamp the TrimBox to the MediaBox
  const t = { x0: Math.max(b.trim.x0, b.media.x0), y0: Math.max(b.trim.y0, b.media.y0), x1: Math.min(b.trim.x1, b.media.x1), y1: Math.min(b.trim.y1, b.media.y1) };
  const W = (b.media.x1 - b.media.x0) * k, H = (b.media.y1 - b.media.y0) * k;
  const ux = (t.x0 - b.media.x0) * k, uy = (b.media.y1 - t.y1) * k, uw = (t.x1 - t.x0) * k, uh = (t.y1 - t.y0) * k;
  let x = ux, y = uy, w = uw, h = uh;
  if (b.rot === 90) { x = H - uy - uh; y = ux; w = uh; h = uw; }
  else if (b.rot === 180) { x = W - ux - uw; y = H - uy - uh; }
  else if (b.rot === 270) { x = uy; y = W - ux - uw; w = uh; h = uw; }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/* The trim size in inches, as the piece is held (rotation applied) */
export function trimInches(b: PageBoxes): { w: number; h: number } {
  const swap = b.rot === 90 || b.rot === 270;
  const tw = (b.trim.x1 - b.trim.x0) / 72, th = (b.trim.y1 - b.trim.y0) / 72;
  return { w: Math.round((swap ? th : tw) * 1000) / 1000, h: Math.round((swap ? tw : th) * 1000) / 1000 };
}

/* pdftotext -bbox-layout output, as blocks of lines per page */
export function parseBboxLayout(html: string): TextBlocks[] {
  return html.split(/<page\b/).slice(1).map((pg) => {
    const blocks: TextBlocks = [];
    for (const bm of pg.matchAll(/<block\b[^>]*>([\s\S]*?)<\/block>/g)) {
      const ls: TextLine[] = [];
      for (const l of bm[1].matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([\s\S]*?)<\/line>/g)) {
        const [x0, y0, x1, y1] = [l[1], l[2], l[3], l[4]].map(Number);
        const text = [...l[5].matchAll(/<word[^>]*>([\s\S]*?)<\/word>/g)].map((w) => decodeEntities(w[1])).join(" ").trim();
        if (text) ls.push({ text, x0, y0, x1, y1 });
      }
      if (ls.length) blocks.push(ls);
    }
    return blocks;
  });
}

/* The printed text of a page, inside its TrimBox: blocks in reading order, plus the largest lines as headline
   candidates. Feeds alt text and the mailer copy finder; nothing here is required for the art. */
export function pageText(page: TextBlocks, b: PageBoxes): { text: string; heads: string[] } {
  const t = b.rot ? null : { x0: b.trim.x0 - b.media.x0, y0: b.media.y1 - b.trim.y1, x1: b.trim.x1 - b.media.x0, y1: b.media.y1 - b.trim.y0 };
  const lines: { text: string; h: number; block: number }[] = [];
  const blocks: string[] = [];
  let prev: { x0: number; y1: number; h: number } | null = null;
  for (const block of page) {
    const ls: { text: string; x0: number; y0: number; y1: number; h: number }[] = [];
    for (const l of block) {
      const cx = (l.x0 + l.x1) / 2, cy = (l.y0 + l.y1) / 2;
      if (t && (cx < t.x0 || cx > t.x1 || cy < t.y0 || cy > t.y1)) continue;
      if (l.text) ls.push({ text: l.text, x0: l.x0, y0: l.y0, y1: l.y1, h: l.y1 - l.y0 });
    }
    if (!ls.length) continue;
    /* A reader often makes every line of loosely leaded copy its own block. A block that carries on from the one
       above (same left edge and type size, less than half a line between them) is the same paragraph. */
    const a = ls[0];
    const gap = prev ? a.y0 - prev.y1 : Infinity;
    const carries = prev && Math.abs(a.x0 - prev.x0) <= a.h * 0.5 && Math.abs(a.h - prev.h) <= prev.h * 0.15 && gap >= -prev.h * 0.2 && gap <= prev.h * 0.6;
    const text = ls.map((l) => l.text).join("\n");
    if (carries) blocks[blocks.length - 1] += "\n" + text; else blocks.push(text);
    for (const l of ls) lines.push({ text: l.text, h: l.h, block: blocks.length - 1 });
    const z = ls[ls.length - 1];
    prev = { x0: z.x0, y1: z.y1, h: z.h };
  }
  const hs = lines.map((l) => l.h).sort((a, c) => a - c);
  const median = hs[Math.floor(hs.length / 2)] || 0;
  const heads: string[] = [];
  const big = lines.filter((l) => median && l.h >= median * 1.6);
  for (let k = 0; k < big.length; k++) {
    const prev = big[k - 1];
    if (prev && prev.block === big[k].block && Math.abs(prev.h - big[k].h) <= prev.h * 0.12) heads[heads.length - 1] += " " + big[k].text;
    else heads.push(big[k].text);
  }
  const sizeOf = (h: string) => Math.max(...big.filter((l) => h.includes(l.text)).map((l) => l.h));
  return { text: blocks.join("\n\n"), heads: heads.sort((a, c) => sizeOf(c) - sizeOf(a)).slice(0, 4) };
}

/* ---------- lines and blocks from loose text runs (pdf.js) ---------- */

/* One run of text as a PDF reader reports it: where its baseline starts, how wide it is and its type size, in
   points from the top left of the MediaBox. asc and desc are the font's own reach above and below the baseline, as
   parts of the type size: with them a line is as tall as pdftotext makes it, so the same lines count as headlines. */
export interface TextRun { text: string; x: number; y: number; w: number; size: number; asc?: number; desc?: number; tilt?: number }

/* A pdf.js text item as a run. m is the item's matrix in page pixels at 72 dpi (its own transform through the
   viewport's). Type that is mirrored, upside down or turned on its side isn't running text and gives null. Type set
   at a slight angle (a handwritten note, a pull quote) is kept, with its slope. */
export function textRun(m: number[], str: string, width: number, font?: { ascent?: number; descent?: number } | null): TextRun | null {
  const size = Math.hypot(m[2], m[3]);
  if (!str || !(size > 0) || m[0] <= 0) return null;
  const slope = m[1] / m[0];
  if (Math.abs(slope) > 0.27) return null; // about 15 degrees
  const run: TextRun = { text: str, x: m[4], y: m[5], w: Math.max(0, width), size };
  if (Math.abs(slope) > 0.02) run.tilt = slope;
  const a = Number(font?.ascent), d = Number(font?.descent);
  if (a > 0 && Number.isFinite(d)) { run.asc = Math.min(1.05, Math.max(0.5, a)); run.desc = Math.min(0.4, Math.max(0.1, Math.abs(d))); }
  return run;
}

/* A page's text as runs, from pdf.js: `items` and `styles` are what getTextContent() gives, `toPage` is the
   viewport's transform at scale 1 (PDF points, from the top left of the page as drawn). */
export function runsFromItems(items: readonly unknown[], styles: Record<string, { ascent?: number; descent?: number } | undefined>, toPage: number[]): TextRun[] {
  const out: TextRun[] = [];
  const [a, b, c, d, e, f] = toPage;
  for (const it of items as { str?: unknown; transform?: number[]; width?: number; fontName?: string }[]) {
    if (!it || typeof it.str !== "string" || !it.transform) continue;
    const t = it.transform;
    const m = [a * t[0] + c * t[1], b * t[0] + d * t[1], a * t[2] + c * t[3], b * t[2] + d * t[3], a * t[4] + c * t[5] + e, b * t[4] + d * t[5] + f];
    const run = textRun(m, it.str, it.width || 0, it.fontName ? styles[it.fontName] : null);
    if (run) out.push(run);
  }
  return out;
}

/* ----- wide letterspacing -----
   A reader that meets widely tracked type ("C O M M U N I T Y  F U N D") reports a space after every letter, and
   often loses which of those spaces were between words. The letters are joined back up; where the word breaks
   were lost too, they are put back wherever the letters spell words the document uses elsewhere. */
const TOKEN = /^[\p{L}\p{N}&'’.,:;!?-]{1,2}$/u;
function spaced(s: string, min: number): boolean {
  const t = s.split(" ");
  return t.length >= min && t.every((x) => TOKEN.test(x)) && t.filter((x) => x.length === 1).length >= t.length * 0.6;
}
const COMMON = ["the", "and", "for", "from", "with", "your", "our", "you", "this", "that", "all", "are", "new", "not", "now", "one", "who", "how", "why",
  "of", "to", "in", "on", "at", "by", "we", "is", "be", "it", "as", "or", "an", "my", "us", "up", "no", "so", "do"];

/* The words a document uses, for putting word breaks back into joined-up letterspaced lines. A letterspaced run
   that is one word nothing else spells ("C O M M U N I T Y") counts as a word too. */
export function vocabOf(pages: TextRun[][]): Set<string> {
  const out = new Set<string>(COMMON);
  const tracked: string[] = [];
  for (const runs of pages) for (const r of runs) {
    const text = r.text.trim();
    if (spaced(text, 3)) tracked.push(text.replace(/ /g, ""));
    else for (const w of text.toLowerCase().match(/\p{L}{3,}/gu) || []) out.add(w);
  }
  for (const t of tracked) if (/^\p{L}{3,14}$/u.test(t) && reword(t, out) === t) out.add(t.toLowerCase());
  return out;
}
/* "FROMTHENEIGHBORSCIRCLE" -> "FROM THE NEIGHBORS CIRCLE", when every piece is a known word; the fewest pieces win */
function reword(s: string, vocab: Set<string>): string {
  if (!/^\p{L}{6,60}$/u.test(s)) return s;
  const low = s.toLowerCase(), n = low.length;
  if (vocab.has(low)) return s;
  const best: number[] = new Array(n + 1).fill(Infinity), from: number[] = new Array(n + 1).fill(-1);
  best[0] = 0;
  for (let i = 0; i < n; i++) {
    if (best[i] === Infinity) continue;
    for (let j = i + 2; j <= Math.min(n, i + 24); j++) {
      if (vocab.has(low.slice(i, j)) && best[i] + 1 < best[j]) { best[j] = best[i] + 1; from[j] = i; }
    }
  }
  if (best[n] === Infinity) return s;
  const cuts: number[] = [];
  for (let k = n; k > 0; k = from[k]) cuts.unshift(k);
  let at = 0;
  return cuts.map((c) => { const w = s.slice(at, c); at = c; return w; }).join(" ");
}

/* Runs -> lines -> blocks, the way pdftotext lays a page out: runs on one baseline make a line, a wide gap splits
   the line into columns, and lines stacked closely with a shared edge make a block. vocab (see vocabOf) is used
   only to put word breaks back into letterspaced lines. */
export function blocksFromRuns(runs: TextRun[], vocab?: Set<string>): TextBlocks {
  const rs = runs.filter((r) => r.text && r.size > 0 && !r.tilt).sort((a, b) => a.y - b.y || a.x - b.x);
  const tilted = runs.filter((r) => r.text && r.size > 0 && r.tilt);
  /* 1. baselines */
  const rows: TextRun[][] = [];
  for (const r of rs) {
    const row = rows[rows.length - 1];
    const base = row?.[0];
    if (base && Math.abs(r.y - base.y) <= Math.min(base.size, r.size) * 0.3) row.push(r); else rows.push([r]);
  }
  /* 2. lines: a row, split where the gap is wider than a couple of characters. A line is kept as the stretches
     between its certain word breaks (a space the reader reported on its own, or a clear gap), so letterspaced
     stretches can be joined up one at a time. */
  interface L extends TextLine { size: number; base: number }
  const lines: L[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let cur: { parts: string[]; open: boolean; x0: number; x1: number; y: number; size: number; asc: number; desc: number } | null = null;
    const flush = () => {
      if (!cur) return;
      const parts = cur.parts.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
      const tracked = parts.some((p) => spaced(p, 4));
      const text = parts.map((p) => {
        if (!tracked || !spaced(p, 2)) return p;
        const joined = p.replace(/ /g, "");
        return vocab ? reword(joined, vocab) : joined;
      }).join(" ");
      if (text) lines.push({ text, x0: cur.x0, x1: cur.x1, y0: cur.y - cur.size * cur.asc, y1: cur.y + cur.size * cur.desc, size: cur.size, base: cur.y });
      cur = null;
    };
    for (const r of row) {
      if (!r.text.trim()) { if (cur) cur.open = false; continue; }
      const asc = r.asc ?? 0.9, desc = r.desc ?? 0.25;
      if (cur) {
        const gap = r.x - cur.x1, em = Math.max(cur.size, r.size);
        if (gap > em * 1.6) flush();
        else {
          if (!cur.open || gap > em * 0.18) cur.parts.push(r.text); else cur.parts[cur.parts.length - 1] += r.text;
          cur.open = true;
          cur.x1 = Math.max(cur.x1, r.x + r.w);
          if (r.size > cur.size) { cur.size = r.size; cur.asc = asc; cur.desc = desc; }
          continue;
        }
      }
      cur = { parts: [r.text], open: true, x0: r.x, x1: r.x + r.w, y: r.y, size: r.size, asc, desc };
    }
    flush();
  }
  /* 2b. type set at a slight angle: runs along one sloped baseline make a line, and the line is as tall as the
     upright box around it, which is how pdftotext measures it */
  if (tilted.length) {
    const groups: { slope: number; key: number; runs: TextRun[] }[] = [];
    for (const r of tilted) {
      const slope = r.tilt as number, key = r.y - r.x * slope;
      const g = groups.find((o) => Math.abs(o.slope - slope) < 0.02 && Math.abs(o.key - key) <= r.size * 0.3);
      if (g) g.runs.push(r); else groups.push({ slope, key, runs: [r] });
    }
    for (const g of groups) {
      g.runs.sort((a, b) => a.x - b.x);
      const cos = 1 / Math.hypot(1, g.slope), sin = g.slope * cos;
      let text = "", x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, size = 0, end = NaN;
      for (const r of g.runs) {
        if (!r.text.trim()) { text += " "; continue; }
        if (text && r.x - end > r.size * 0.18 && !/\s$/.test(text)) text += " ";
        text += r.text;
        const up = (r.asc ?? 0.9) * r.size, down = (r.desc ?? 0.25) * r.size, ex = r.x + cos * r.w, ey = r.y + sin * r.w;
        for (const [x, y] of [[r.x + sin * up, r.y - cos * up], [r.x - sin * down, r.y + cos * down], [ex + sin * up, ey - cos * up], [ex - sin * down, ey + cos * down]]) {
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        size = Math.max(size, r.size); end = ex;
      }
      text = text.replace(/\s+/g, " ").trim();
      if (text) lines.push({ text, x0, x1, y0, y1, size, base: g.key + ((x0 + x1) / 2) * g.slope });
    }
    lines.sort((a, b) => a.base - b.base);
  }
  /* 3. blocks: a line joins the block right above it when they overlap and the leading is ordinary */
  const blocks: { lines: L[]; x0: number; x1: number }[] = [];
  for (const l of lines) {
    let best: (typeof blocks)[number] | null = null;
    for (const b of blocks) {
      const last = b.lines[b.lines.length - 1];
      const lead = l.base - last.base; // baseline to baseline: ordinary leading is 1 to 1.9 times the type size
      const overlap = Math.min(l.x1, b.x1) - Math.max(l.x0, b.x0);
      const alike = Math.abs(l.size - last.size) <= Math.max(l.size, last.size) * 0.25;
      if (lead >= last.size * 0.55 && lead <= last.size * 1.9 && overlap > 0 && alike) {
        if (!best || last.y1 > best.lines[best.lines.length - 1].y1) best = b;
      }
    }
    if (best) { best.lines.push(l); best.x0 = Math.min(best.x0, l.x0); best.x1 = Math.max(best.x1, l.x1); }
    else blocks.push({ lines: [l], x0: l.x0, x1: l.x1 });
  }
  return blocks.map((b) => b.lines.map(({ size: _s, base: _b, ...l }) => l));
}
