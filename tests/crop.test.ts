/* The crop on import: a print file with bleed and printer's marks comes in cut to its trim, whether the file says
   where that is (the TrimBox) or only shows it (crop marks); a page with neither comes in whole. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { trimCrop, trimInches, type Box, type PageBoxes } from "../shared/pdftext.ts";
import { MARK_DPI, boxFromCrop, findCropMarks, marksNote, realTrim, trimFromMarks, type Pixels } from "../shared/trimmarks.ts";
import { plainPdf, readSheet, sheetPdf, ticketsPdf, type SheetOpts } from "./sheets.ts";

/* ---------- the mark search, on pictures drawn here ---------- */

const PT = MARK_DPI / 72;
/* a white sheet to draw on, in points from the top left */
function sheet(wPt: number, hPt: number) {
  const w = Math.round(wPt * PT), h = Math.round(hPt * PT), px = new Uint8Array(w * h).fill(255);
  const fill = (x0: number, y0: number, x1: number, y1: number, v = 0) => {
    for (let y = Math.max(0, Math.round(y0 * PT)); y < Math.min(h, Math.round(y1 * PT)); y++) for (let x = Math.max(0, Math.round(x0 * PT)); x < Math.min(w, Math.round(x1 * PT)); x++) px[y * w + x] = v;
  };
  /* hairlines, a pixel wide */
  const across = (y: number, x0: number, x1: number) => fill(x0, y, x1, y + 1 / PT);
  const down = (x: number, y0: number, y1: number) => fill(x, y0, x + 1 / PT, y1);
  /* crop marks around a rectangle: `off` from each corner, `len` long */
  const marks = (r: Box, off = 9, len = 18, corners = "tl tr bl br") => {
    if (corners.includes("tl")) { across(r.y0, r.x0 - off - len, r.x0 - off); down(r.x0, r.y0 - off - len, r.y0 - off); }
    if (corners.includes("tr")) { across(r.y0, r.x1 + off, r.x1 + off + len); down(r.x1, r.y0 - off - len, r.y0 - off); }
    if (corners.includes("bl")) { across(r.y1, r.x0 - off - len, r.x0 - off); down(r.x0, r.y1 + off, r.y1 + off + len); }
    if (corners.includes("br")) { across(r.y1, r.x1 + off, r.x1 + off + len); down(r.x1, r.y1 + off, r.y1 + off + len); }
  };
  const pixels: Pixels = { w, h, px, bpp: 1 };
  return { pixels, fill, across, down, marks };
}
const PIECE: Box = { x0: 36, y0: 36, x1: 720, y1: 333 };   // 9.5 by 4.125 inches on a sheet with half an inch around it
const inPt = (m: { x0: number; y0: number; x1: number; y1: number } | null) => m && { x0: m.x0 / PT, y0: m.y0 / PT, x1: m.x1 / PT, y1: m.y1 / PT };
const close = (got: Box | null, want: Box, by = 0.6) => !!got && Math.max(Math.abs(got.x0 - want.x0), Math.abs(got.y0 - want.y0), Math.abs(got.x1 - want.x1), Math.abs(got.y1 - want.y1)) <= by;

test("crop marks at the four corners give the cut", () => {
  const s = sheet(756, 369);
  s.fill(27, 27, 729, 342, 60);   // art out to an eighth of an inch of bleed
  s.marks(PIECE);
  const got = findCropMarks(s.pixels);
  assert.equal(got?.corners, 4);
  assert.ok(close(inPt(got), PIECE), JSON.stringify(inPt(got)));
});

test("marks that start inside the bleed still point at the same corner", () => {
  /* a layout program's own default: the marks start 6 points out, over 9 points of bleed */
  const s = sheet(756, 369);
  s.marks(PIECE, 6, 18);
  s.fill(27, 27, 729, 342, 30);
  assert.ok(close(inPt(findCropMarks(s.pixels)), PIECE), "dark art over the start of each mark");
});

test("three corners are enough, two are not", () => {
  const three = sheet(756, 369);
  three.marks(PIECE, 9, 18, "tl tr bl");
  const got = findCropMarks(three.pixels);
  assert.equal(got?.corners, 3);
  assert.ok(close(inPt(got), PIECE));
  const two = sheet(756, 369);
  two.marks(PIECE, 9, 18, "tl br");
  assert.equal(findCropMarks(two.pixels), null);
});

test("with bleed marks as well, the cut is the inner rectangle", () => {
  const s = sheet(792, 405), piece = { x0: 54, y0: 54, x1: 738, y1: 351 };
  s.marks(piece, 12, 18);
  s.marks({ x0: 45, y0: 45, x1: 747, y1: 360 }, 12, 18);
  assert.ok(close(inPt(findCropMarks(s.pixels)), piece));
});

test("things that are not crop marks leave the page alone", async (t) => {
  await t.test("a border and rules", () => {
    const s = sheet(612, 792);
    s.across(18, 18, 594); s.across(774, 18, 594); s.down(18, 18, 774); s.down(594, 18, 774);
    s.across(92, 54, 558);
    assert.equal(findCropMarks(s.pixels), null);
  });
  await t.test("brackets at the corners of a picture, pointing in", () => {
    const s = sheet(612, 792), r = { x0: 100, y0: 150, x1: 500, y1: 600 };
    for (const [x, y, sx, sy] of [[r.x0, r.y0, 1, 1], [r.x1, r.y0, -1, 1], [r.x0, r.y1, 1, -1], [r.x1, r.y1, -1, -1]] as const) {
      s.across(y, Math.min(x + sx * 3, x + sx * 21), Math.max(x + sx * 3, x + sx * 21));
      s.down(x, Math.min(y + sy * 3, y + sy * 21), Math.max(y + sy * 3, y + sy * 21));
    }
    assert.equal(findCropMarks(s.pixels), null);
  });
  await t.test("lines that meet at the corner", () => {
    const s = sheet(756, 369);
    s.marks(PIECE, 0, 24);
    assert.equal(findCropMarks(s.pixels), null);
  });
  await t.test("the dashes of a dashed rule", () => {
    /* dashes on every side of the piece, in line with its edges: each is a short thin line outside a corner,
       but a crop mark is the last thing on its line and a dash has the next dash after it */
    const s = sheet(756, 369);
    for (let x = 0; x < 756; x += 14) { if (x + 8 < PIECE.x0 - 4 || x > PIECE.x1 + 4) { s.across(PIECE.y0, x, x + 8); s.across(PIECE.y1, x, x + 8); } }
    for (let y = 0; y < 369; y += 14) { if (y + 8 < PIECE.y0 - 4 || y > PIECE.y1 + 4) { s.down(PIECE.x0, y, y + 8); s.down(PIECE.x1, y, y + 8); } }
    assert.equal(findCropMarks(s.pixels), null);
    /* the dash nearest each corner, on its own, would be one */
    const lone = sheet(756, 369);
    lone.marks(PIECE, 14, 8);
    assert.ok(close(inPt(findCropMarks(lone.pixels)), PIECE));
  });
  await t.test("marks around something much smaller than the sheet", () => {
    const s = sheet(1224, 1584);
    s.marks({ x0: 400, y0: 600, x1: 700, y1: 800 });
    assert.equal(findCropMarks(s.pixels), null);
  });
  await t.test("thick bars", () => {
    const s = sheet(756, 369);
    for (const [x, y] of [[PIECE.x0, PIECE.y0], [PIECE.x1, PIECE.y0], [PIECE.x0, PIECE.y1], [PIECE.x1, PIECE.y1]]) {
      const sx = x === PIECE.x0 ? -1 : 1, sy = y === PIECE.y0 ? -1 : 1;
      s.fill(Math.min(x + sx * 9, x + sx * 27), y - 3, Math.max(x + sx * 9, x + sx * 27), y + 3);
      s.fill(x - 3, Math.min(y + sy * 9, y + sy * 27), x + 3, Math.max(y + sy * 9, y + sy * 27));
    }
    assert.equal(findCropMarks(s.pixels), null);
  });
});

test("the picture maps back to the page whichever way the page is turned", () => {
  const media = { x0: 0, y0: 0, x1: 756, y1: 369 }, trim = { x0: 36, y0: 27, x1: 700, y1: 333 };
  for (const rot of [0, 90, 180, 270]) {
    const b: PageBoxes = { page: 1, media, trim, rot };
    const c = trimCrop(b, 144);
    assert.deepEqual(boxFromCrop(b, { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }, 144), trim, `rotated ${rot}`);
  }
  /* a media box that doesn't start at zero */
  const b: PageBoxes = { page: 1, media: { x0: 10, y0: 20, x1: 766, y1: 389 }, trim: { x0: 46, y0: 56, x1: 730, y1: 353 }, rot: 0 };
  const c = trimCrop(b, 144);
  assert.deepEqual(boxFromCrop(b, { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }, 144), b.trim);
});

test("a found trim is set to the sixteenth of an inch it is nearly at", () => {
  const s = sheet(756, 369);
  /* a hairline lands on a whole pixel: the marks here are a third of a point off the true corners */
  s.marks({ x0: 36.3, y0: 36.3, x1: 719.8, y1: 333.2 });
  const b: PageBoxes = { page: 1, media: { x0: 0, y0: 0, x1: 756, y1: 369 }, trim: { x0: 0, y0: 0, x1: 756, y1: 369 }, rot: 0 };
  const trim = trimFromMarks(b, s.pixels, MARK_DPI)!;
  assert.deepEqual(trimInches({ ...b, trim }), { w: 9.5, h: 4.125 });
  /* an A4 sheet stays the size it is */
  const a4 = sheet(655.28, 901.89);
  a4.marks({ x0: 30, y0: 30, x1: 625.28, y1: 871.89 });
  const m: Box = { x0: 0, y0: 0, x1: 655.28, y1: 901.89 };
  const got = trimFromMarks({ page: 1, media: m, trim: m, rot: 0 }, a4.pixels, MARK_DPI)!;
  assert.ok(Math.abs(got.x1 - got.x0 - 595.28) < 0.6 && Math.abs(got.y1 - got.y0 - 841.89) < 0.6, JSON.stringify(got));
});

test("a TrimBox counts when it is inside the page and smaller than it", () => {
  const media = { x0: 0, y0: 0, x1: 756, y1: 369 };
  assert.deepEqual(realTrim(media, { x0: 36, y0: 36, x1: 720, y1: 333 }), { x0: 36, y0: 36, x1: 720, y1: 333 });
  assert.equal(realTrim(media, media), null, "a file without one reports the page");
  assert.equal(realTrim(media, { x0: 0.4, y0: 0, x1: 756, y1: 368.5 }), null, "a hair off the page is the page");
  assert.equal(realTrim(media, { x0: 900, y0: 0, x1: 1200, y1: 300 }), null, "off the page");
  assert.equal(realTrim(media, null), null);
  assert.deepEqual(realTrim(media, { x0: 0, y0: 0, x1: 756, y1: 300 }), { x0: 0, y0: 0, x1: 756, y1: 300 }, "cut on one side only");
});

test("the import says so when pages were cut at their marks, and nothing otherwise", () => {
  const p = (cut: PageBoxes["cut"]): PageBoxes => ({ page: 1, media: PIECE, trim: PIECE, rot: 0, cut });
  assert.equal(marksNote([p("box"), p("page")]), "");
  assert.equal(marksNote([p("marks"), p("marks")]), ", cropped to the crop marks");
  assert.equal(marksNote([p("marks"), p("box"), p("page")]), ", 1 cropped to the crop marks");
});

/* ---------- whole files, drawn by pdf.js as the browser version draws them ---------- */

async function read(t: { skip: (why: string) => void }, bytes: Uint8Array): Promise<PageBoxes[] | null> {
  try { return await readSheet(bytes); }
  catch (e) { t.skip(`no canvas to draw the pages on here: ${(e as Error).message}`); return null; }
}

const SHEETS: [string, SheetOpts][] = [
  ["hairline marks, dark art to the bleed", {}],
  ["art on white", { dark: false }],
  ["marks that start inside the bleed", { offset: 6 }],
  ["bleed marks as well", { bleedMarks: true, margin: 54 }],
  ["marks at three corners", { corners: ["tl", "tr", "bl"] }],
  ["heavier marks, nothing else in the margin", { extras: false, weight: 1 }],
  ["a letter with an inch and a half around it", { trimW: 612, trimH: 792, margin: 108 }],
  ["turned a quarter", { rotate: 90 }],
  ["turned three quarters", { rotate: 270 }],
  ["upside down", { rotate: 180 }],
];

test("a print file with bleed and crop marks but no TrimBox is cut at its marks", async (t) => {
  for (const [name, o] of SHEETS) {
    const made = await sheetPdf(o);
    const pages = await read(t, made.bytes);
    if (!pages) return;
    const [b] = pages;
    assert.equal(b.cut, "marks", name);
    assert.ok(close(b.trim, made.trim, 0.3), `${name}: ${JSON.stringify(b.trim)}, expected ${JSON.stringify(made.trim)}`);
    const want = { w: (o.trimW ?? 684) / 72, h: (o.trimH ?? 297) / 72 }, got = trimInches(b), swap = b.rot === 90 || b.rot === 270;
    assert.deepEqual(got, swap ? { w: want.h, h: want.w } : want, name);
    /* the 300 dpi crop is the piece, not the sheet */
    const c = trimCrop(b, 300);
    assert.deepEqual([c.w, c.h], [Math.round(got.w * 300), Math.round(got.h * 300)], name);
  }
});

test("a file that says where its trim is is cut there, marks or no marks", async (t) => {
  /* the TrimBox is set a quarter inch inside the marks, to tell the two apart */
  const made = await sheetPdf({ trimBox: true });
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(made.bytes);
  doc.getPage(0).setTrimBox(54, 54, 648, 261);
  const pages = await read(t, await doc.save());
  if (!pages) return;
  assert.equal(pages[0].cut, "box");
  assert.deepEqual(pages[0].trim, { x0: 54, y0: 54, x1: 702, y1: 315 });
});

test("pages without marks come in whole", async (t) => {
  for (const [name, bytes] of [["a letter with a border, rules, a bracketed photo and a dashed coupon", await plainPdf()], ["a sheet of dashed tickets", await ticketsPdf()],
    ["two of the four marks", (await sheetPdf({ corners: ["tl", "br"], extras: false })).bytes]] as const) {
    const pages = await read(t, bytes);
    if (!pages) return;
    assert.equal(pages[0].cut, "page", name);
    assert.deepEqual(pages[0].trim, pages[0].media, name);
  }
});

/* ---------- the local version, which reads pages with poppler ---------- */

test("the local import reads the same trims with poppler", async (t) => {
  try { execFileSync("pdftoppm", ["-v"], { stdio: "ignore" }); execFileSync("pdfinfo", ["-v"], { stdio: "ignore" }); }
  catch { return t.skip("poppler isn't installed here"); }
  const { readPdfBoxes } = await import("../server/pipeline.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "instagive-crop-"));
  try {
    const put = (name: string, bytes: Uint8Array) => { const f = path.join(dir, name); fs.writeFileSync(f, bytes); return f; };
    const marked = await sheetPdf({ offset: 6 });
    const [m] = await readPdfBoxes(put("marked.pdf", marked.bytes));
    assert.equal(m.cut, "marks");
    assert.ok(close(m.trim, marked.trim, 0.3), JSON.stringify(m.trim));
    assert.deepEqual(trimInches(m), { w: 9.5, h: 4.125 });

    const turned = await sheetPdf({ rotate: 90, bleedMarks: true, margin: 54 });
    const [r] = await readPdfBoxes(put("turned.pdf", turned.bytes));
    assert.equal(r.cut, "marks");
    assert.ok(close(r.trim, turned.trim, 0.3), JSON.stringify(r.trim));

    const boxed = await sheetPdf({ trimBox: true });
    const [b] = await readPdfBoxes(put("boxed.pdf", boxed.bytes));
    assert.equal(b.cut, "box");
    assert.deepEqual(b.trim, boxed.trim);

    for (const [name, bytes] of [["plain.pdf", await plainPdf()], ["tickets.pdf", await ticketsPdf()]] as const) {
      const [p] = await readPdfBoxes(put(name, bytes));
      assert.equal(p.cut, "page", name);
      assert.deepEqual(p.trim, p.media, name);
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ["boxed.pdf", "marked.pdf", "plain.pdf", "tickets.pdf", "turned.pdf"], "nothing left beside the files");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
