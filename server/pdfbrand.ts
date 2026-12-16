/* Brand from the print PDF: the client's logo, cropped from the art exactly as printed, and the color the pieces
   use most. Both are guesses, shown for a look before anyone relies on them. The finding itself is in
   shared/brandscan.ts (the browser version uses it too); this file reads the pages with poppler. Nothing is
   redrawn or recolored: the crop is the page itself, rendered sharp. */
import fs from "node:fs";
import path from "node:path";
import type { PdfBrand, PdfBrandReq } from "../shared/api.ts";
import { guessOrg } from "../shared/extract.ts";
import { baseName } from "../shared/files.ts";
import { BRAND_DPI, BRAND_MAX_PAGES, Tally, brandColors, chooseLogo, linesOnRaster, logoCandidates, logoCrop, nameWords, noLogoNote,
  type Cand, type Raster } from "../shared/brandscan.ts";
import { trimCrop, type PageBoxes, type TextLine } from "../shared/pdftext.ts";
import { pdfLines, readPdfBoxes, run } from "./pipeline.ts";
import { HttpError, projectDir, registerAsset, resolveInProject, toRel } from "./projects.ts";

const stamp = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function parsePpm(buf: Buffer): Raster {
  const tok: string[] = [];
  let i = 0;
  const ws = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
  while (tok.length < 4 && i < buf.length) {
    while (i < buf.length && ws(buf[i])) i++;
    if (buf[i] === 0x23) { while (i < buf.length && buf[i] !== 0x0a) i++; continue; }
    const s = i;
    while (i < buf.length && !ws(buf[i])) i++;
    tok.push(buf.subarray(s, i).toString("ascii"));
  }
  const w = Number(tok[1]), h = Number(tok[2]);
  if (tok[0] !== "P6" || tok[3] !== "255" || !w || !h) throw new Error("Unexpected page image.");
  return { w, h, px: buf.subarray(i + 1, i + 1 + w * h * 3), bpp: 3 };
}

/* One page, inside its trim, as raw pixels */
async function raster(src: string, b: PageBoxes): Promise<Raster> {
  const c = trimCrop(b, BRAND_DPI);
  const base = `${src}.${stamp()}.p${b.page}`;
  try {
    await run("pdftoppm", ["-r", String(BRAND_DPI), "-f", String(b.page), "-l", String(b.page),
      "-x", String(c.x), "-y", String(c.y), "-W", String(c.w), "-H", String(c.h), "-singlefile", src, base]);
    return parsePpm(await fs.promises.readFile(`${base}.ppm`));
  } finally {
    await fs.promises.rm(`${base}.ppm`, { force: true });
  }
}

/* The text layer's lines, placed on the same pixels (unrotated pages only) */
async function textLines(src: string, boxes: PageBoxes[]): Promise<Map<number, TextLine[]>> {
  const out = new Map<number, TextLine[]>();
  try {
    (await pdfLines(src)).forEach((pg, i) => {
      const b = boxes[i];
      if (b && !b.rot) out.set(b.page, linesOnRaster(pg.flat(), b));
    });
  } catch (e) {
    console.warn(`[instagive] pdftotext: ${(e as Error).message}`);
  }
  return out;
}

export async function pdfBrand(slug: string, body: PdfBrandReq): Promise<PdfBrand> {
  const src = resolveInProject(slug, body?.source);
  if (!fs.existsSync(src) || !/\.pdf$/i.test(src)) throw new HttpError(404, `No PDF “${body?.source}” in the project.`);
  const boxes = (await readPdfBoxes(src)).slice(0, BRAND_MAX_PAGES);
  const lines = await textLines(src, boxes);
  const allText = boxes.map((b) => (lines.get(b.page) || []).map((l) => l.text).join("\n"));
  const orgName = (typeof body.org === "string" && body.org.trim()) || guessOrg(allText) || "";
  const org = nameWords(orgName);

  const tally = new Tally();
  const all: Cand[] = [];
  for (const b of boxes) {
    let r: Raster;
    try { r = await raster(src, b); } catch (e) { console.warn(`[instagive] page ${b.page}: ${(e as Error).message}`); continue; }
    const got = logoCandidates(r, b.page, b.rot ? [] : lines.get(b.page) || [], org, tally);
    /* a crop from colored stock would carry a patch of the stock with it */
    if (!b.rot && got.whiteStock) all.push(...got.cands);
  }

  const best = chooseLogo(all);
  const out: PdfBrand = { logo: null, colors: [], primary: null, note: null };
  if (best) {
    const c = logoCrop(best, boxes.find((x) => x.page === best.page)!);
    const dir = path.join(projectDir(slug), "uploads", "print");
    await fs.promises.mkdir(dir, { recursive: true });
    const base = path.join(dir, `${baseName(src)}-logo-${stamp().slice(-5)}`);
    await run("pdftoppm", ["-png", "-r", String(c.res), "-f", String(best.page), "-l", String(best.page),
      "-x", String(c.x), "-y", String(c.y), "-W", String(c.w), "-H", String(c.h), "-singlefile", src, base]);
    const asset = await registerAsset(slug, toRel(slug, `${base}.png`), { original: toRel(slug, src) });
    out.logo = { file: asset.path, w: asset.w || 0, h: asset.h || 0, page: best.page, why: best.why.join(", "), asset };
  } else {
    out.note = noLogoNote(all);
  }
  Object.assign(out, brandColors(tally, best));
  return out;
}
