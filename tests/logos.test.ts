/* Logos: finding the client's logo and main color on the print art, sorting logo files into their slots, and
   clearing the white box from a compact mark. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { BRAND_DPI, Tally, brandColors, chooseLogo, linesOnRaster, logoCandidates, logoCrop, nameWords, type Cand, type Raster } from "../shared/brandscan.ts";
import { guessOrg } from "../shared/extract.ts";
import { svgSize } from "../shared/files.ts";
import { assignLogoSlots, describeLogo, parseColor, svgColors } from "../shared/logos.ts";
import { trimCrop } from "../shared/pdftext.ts";
import { canClearWhite, clearWhiteEdges } from "../shared/whiteout.ts";
import { SAMPLE, readSample } from "./sample.ts";

test("the sample mailer: the logo is found on the envelope and its green is the main color", async (t) => {
  const { doc, pages } = await readSample();
  const org = nameWords(guessOrg(pages.map((p) => p.text)) || "");
  const tally = new Tally();
  const all: Cand[] = [];
  for (const p of pages) {
    const c = trimCrop(p.boxes, BRAND_DPI);
    let r: Raster;
    try {
      const made = doc.canvasFactory.create(c.w, c.h);
      const viewport = p.page.getViewport({ scale: BRAND_DPI / 72, offsetX: -c.x, offsetY: -c.y });
      await p.page.render({ canvas: made.canvas, canvasContext: made.context, viewport, background: "#FFFFFF" }).promise;
      r = { w: c.w, h: c.h, px: made.context.getImageData(0, 0, c.w, c.h).data, bpp: 4 };
    } catch (e) {
      return t.skip(`no canvas to draw the pages on here: ${(e as Error).message}`);
    }
    const got = logoCandidates(r, p.boxes.page, linesOnRaster(p.blocks.flat(), p.boxes), org, tally);
    if (got.whiteStock) all.push(...got.cands);
  }
  const best = chooseLogo(all);
  assert.ok(best, "a logo was found");
  assert.equal(best.page, 1);
  assert.ok(best.named, "the client's name is set with it");
  const crop = logoCrop(best, pages[0].boxes);
  /* the printed logo with its name is about 2.1 by 0.6 inches */
  const w = crop.w / crop.res, h = crop.h / crop.res;
  assert.ok(Math.abs(w - 2.08) < 0.2 && Math.abs(h - 0.59) < 0.1, `crop: ${w.toFixed(2)} × ${h.toFixed(2)} in (${crop.w}×${crop.h} px at ${crop.res} dpi)`);
  const { primary } = brandColors(tally, best);
  const want = parseColor("#145A55")!, got = parseColor(primary || "")!;
  assert.ok(got && want.every((v, i) => Math.abs(v - got[i]) <= 12), `main color ${primary}, expected about #145A55`);
});

test("logo files go to the slot they fit", () => {
  const logos = ["logo.svg", "logo-white.svg", "mark.svg"].map((f) => {
    const text = fs.readFileSync(path.join(SAMPLE, "assets", f), "utf8");
    const size = svgSize(text) || { w: 0, h: 0 };
    return describeLogo(`assets/brand/${f}`, size.w, size.h, true, svgColors(text));
  });
  const slots = Object.fromEntries(assignLogoSlots(logos).map((l) => [path.basename(l.file), l.suggest]));
  assert.deepEqual(slots, { "logo.svg": "logoColor", "logo-white.svg": "logoWhite", "mark.svg": "mark" });
});

/* a dark ring on white, with white in its middle */
function ring(size: number, white = 255) {
  const px = new Uint8ClampedArray(size * size * 4), c = (size - 1) / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - c, y - c), on = d > size * 0.22 && d < size * 0.4, i = (y * size + x) * 4;
    px[i] = on ? 20 : white; px[i + 1] = on ? 90 : white; px[i + 2] = on ? 85 : white; px[i + 3] = 255;
  }
  return px;
}
const alphaAt = (px: Uint8ClampedArray, size: number, x: number, y: number) => px[(y * size + x) * 4 + 3];

test("a mark's white box is cleared from the edge in, and the white inside it stays", () => {
  const size = 120, px = ring(size);
  const { changed } = clearWhiteEdges(px, size, size);
  assert.equal(changed, true);
  assert.equal(alphaAt(px, size, 2, 2), 0, "the corner is clear");
  assert.equal(alphaAt(px, size, 60, 60), 255, "the middle of the ring is still white");
  assert.equal(alphaAt(px, size, 60, 60 - Math.round(size * 0.31)), 255, "the ring is untouched");
});

test("a mark on a colored box, or one already clear, is left alone", () => {
  const size = 120;
  assert.equal(clearWhiteEdges(ring(size, 120), size, size).changed, false, "gray box");
  const once = ring(size); clearWhiteEdges(once, size, size);
  assert.equal(clearWhiteEdges(once, size, size).changed, false, "already cleared");
  assert.equal(canClearWhite("assets/brand/mark.jpg"), true);
  assert.equal(canClearWhite("assets/brand/mark.svg"), false);
  assert.equal(canClearWhite("assets/brand/mark-clear.png"), false);
});
