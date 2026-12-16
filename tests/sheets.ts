/* Made-up print sheets for the crop tests, drawn with pdf-lib: a piece with bleed and printer's marks around it,
   the way a layout program exports one, and plain pages that only look a little like that. Nothing here comes
   from a client's file. */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFPage } from "pdf-lib";
import type { PageBoxes } from "../shared/pdftext.ts";
import { pageBoxes, type Pixels } from "../shared/trimmarks.ts";

export interface SheetOpts {
  trimW?: number; trimH?: number;   // the piece, in points
  bleed?: number;                   // art past the cut
  margin?: number;                  // paper around the cut, where the marks are
  offset?: number;                  // from the corner to where a mark starts
  len?: number; weight?: number;    // of a crop mark
  corners?: ("tl" | "tr" | "bl" | "br")[];
  bleedMarks?: boolean;             // a second set of marks at the bleed
  extras?: boolean;                 // registration targets, a color bar and a slug line
  dark?: boolean;                   // art that prints dark to the edge of the bleed
  trimBox?: boolean;                // say where the cut is, as a layout program does
  rotate?: 0 | 90 | 180 | 270;
}

const BLACK = rgb(0, 0, 0);

function line(page: PDFPage, x0: number, y0: number, x1: number, y1: number, weight: number, dash?: number[]) {
  page.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: weight, color: BLACK, ...(dash ? { dashArray: dash } : {}) });
}

/* One page: a 9.5 by 4.125 inch piece by default, an eighth of an inch of bleed, crop marks at all four corners */
export async function sheetPdf(o: SheetOpts = {}): Promise<{ bytes: Uint8Array; trim: { x0: number; y0: number; x1: number; y1: number }; media: { w: number; h: number } }> {
  const { trimW = 684, trimH = 297, bleed = 9, margin = 36, offset = 9, len = 18, weight = 0.25, corners = ["tl", "tr", "bl", "br"], bleedMarks = false, extras = true, dark = true, trimBox = false, rotate = 0 } = o;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = trimW + margin * 2, H = trimH + margin * 2;
  const page = doc.addPage([W, H]);
  const L = margin, B = margin, R = margin + trimW, T = margin + trimH;

  /* the art, out to the bleed */
  page.drawRectangle({ x: L - bleed, y: B - bleed, width: trimW + bleed * 2, height: trimH + bleed * 2, color: dark ? rgb(0.08, 0.35, 0.33) : rgb(1, 1, 1) });
  page.drawRectangle({ x: L + 24, y: B + 24, width: trimW * 0.55, height: trimH - 48, color: rgb(1, 1, 1) });
  page.drawText("Your gift counts twice", { x: L + 40, y: T - 70, size: 26, font: bold, color: rgb(0.08, 0.2, 0.2) });
  for (let i = 0; i < 5; i++) page.drawText("Neighbors helping neighbors through the winter, one call at a time.", { x: L + 40, y: T - 100 - i * 15, size: 9, font, color: rgb(0.15, 0.15, 0.15) });
  line(page, L + 40, B + 44, L + 40 + 180, B + 44, 0.75);
  page.drawRectangle({ x: R - 150, y: B + 40, width: 110, height: 110, color: rgb(0.95, 0.75, 0.2) });

  /* crop marks: at each corner one across and one down, starting `offset` from it */
  const marks = (x0: number, y0: number, x1: number, y1: number, off: number) => {
    const at = { tl: [x0, y1, -1, 1], tr: [x1, y1, 1, 1], bl: [x0, y0, -1, -1], br: [x1, y0, 1, -1] } as const;
    for (const c of corners) {
      const [x, y, sx, sy] = at[c];
      line(page, x + sx * off, y, x + sx * (off + len), y, weight);
      line(page, x, y + sy * off, x, y + sy * (off + len), weight);
    }
  };
  marks(L, B, R, T, offset);
  if (bleedMarks) marks(L - bleed, B - bleed, R + bleed, T + bleed, offset);

  if (extras) {
    /* registration targets at the middle of each side */
    const target = (x: number, y: number) => {
      page.drawCircle({ x, y, size: 4, borderColor: BLACK, borderWidth: 0.25 });
      line(page, x - 9, y, x + 9, y, 0.25); line(page, x, y - 9, x, y + 9, 0.25);
    };
    const mid = margin / 2 - (bleedMarks ? 4 : 0);
    target(W / 2, H - mid); target(W / 2 + 60, mid); target(mid, H / 2); target(W - mid, H / 2);
    /* a color bar and the slug line */
    const bar = [rgb(0, 1, 1), rgb(1, 0, 1), rgb(1, 1, 0), rgb(0, 0, 0), rgb(0.5, 0.5, 0.5), rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1)];
    bar.forEach((color, i) => page.drawRectangle({ x: W / 2 - 60 + i * 10, y: H - margin / 2 - 14 - (bleedMarks ? 0 : 0), width: 10, height: 6, color }));
    page.drawText("sample-appeal.indd   1   12/16/26   10:15 AM", { x: L + 60, y: 5, size: 5, font, color: BLACK });
  }
  if (trimBox) { page.setTrimBox(L, B, trimW, trimH); page.setBleedBox(L - bleed, B - bleed, trimW + bleed * 2, trimH + bleed * 2); }
  if (rotate) page.setRotation(degrees(rotate));
  return { bytes: await doc.save(), trim: { x0: L, y0: B, x1: R, y1: T }, media: { w: W, h: H } };
}

/* A plain letter page with things on it that are thin lines near corners but are not crop marks: a border, a
   header rule, a photo with corner brackets, a dashed coupon, a block of form boxes */
export async function plainPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 18, y: 18, width: 576, height: 756, borderColor: BLACK, borderWidth: 0.5 });
  line(page, 54, 700, 558, 700, 0.5);
  page.drawText("Hollowbrook Community Fund", { x: 54, y: 716, size: 18, font: bold, color: BLACK });
  for (let i = 0; i < 16; i++) page.drawText("Last February a neighbor called our help line with nowhere else to turn. I will tell you", { x: 54, y: 670 - i * 15, size: 10.5, font, color: BLACK });
  /* a photo with viewfinder brackets at its corners, pointing in */
  page.drawRectangle({ x: 330, y: 250, width: 200, height: 140, color: rgb(0.6, 0.7, 0.75) });
  for (const [x, y, sx, sy] of [[320, 400, 1, -1], [540, 400, -1, -1], [320, 240, 1, 1], [540, 240, -1, 1]] as const) {
    line(page, x, y, x + sx * 16, y, 0.5); line(page, x, y, x, y + sy * 16, 0.5);
  }
  /* a dashed coupon to cut out */
  page.drawRectangle({ x: 54, y: 60, width: 504, height: 150, borderColor: BLACK, borderWidth: 0.75, borderDashArray: [6, 4] });
  page.drawText("YES! Count me in.", { x: 70, y: 180, size: 14, font: bold, color: BLACK });
  /* form boxes */
  for (let i = 0; i < 5; i++) { page.drawRectangle({ x: 70 + i * 60, y: 140, width: 9, height: 9, borderColor: BLACK, borderWidth: 0.5 }); page.drawText(`$${[35, 60, 100, 250, 500][i]}`, { x: 84 + i * 60, y: 141, size: 9, font, color: BLACK }); }
  line(page, 70, 100, 300, 100, 0.5); line(page, 320, 100, 540, 100, 0.5);
  return doc.save();
}

/* A sheet of dashed tickets, three by three: the dashes of the eight around the middle one all point at its
   corners from outside, the way crop marks would */
export async function ticketsPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const x = 36 + c * 184, y = 36 + r * 244;
    /* each side drawn so a dash starts a little in from every corner */
    for (const [x0, y0, x1, y1] of [[x + 4, y, x + 168, y], [x + 4, y + 228, x + 168, y + 228], [x, y + 4, x, y + 224], [x + 172, y + 4, x + 172, y + 224]] as const) line(page, x0, y0, x1, y1, 0.5, [8, 4]);
  }
  return doc.save();
}

/* A PDF's pages and where each is cut, read the way the browser version reads them: pdf-lib for the TrimBox,
   pdf.js for the page and for the picture the mark search looks at. Throws where no canvas is installed. */
export async function readSheet(bytes: Uint8Array): Promise<PageBoxes[]> {
  const lib = await PDFDocument.load(bytes.slice(), { updateMetadata: false });
  const trims = lib.getPages().map((p) => { const t = p.getTrimBox(); return { x0: t.x, y0: t.y, x1: t.x + t.width, y1: t.y + t.height }; });
  const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false, verbosity: 0 }).promise;
  const out: PageBoxes[] = [];
  let failed: Error | null = null;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const [x0, y0, x1, y1] = page.view as number[];
    out.push(await pageBoxes(n, { x0, y0, x1, y1 }, trims[n - 1], page.rotate, async (_b, dpi): Promise<Pixels> => {
      try {
        const viewport = page.getViewport({ scale: dpi / 72 });
        const w = Math.round(viewport.width), h = Math.round(viewport.height);
        const made = doc.canvasFactory.create(w, h);
        await page.render({ canvas: made.canvas, canvasContext: made.context, viewport, background: "#FFFFFF" }).promise;
        return { w, h, px: made.context.getImageData(0, 0, w, h).data, bpp: 4 };
      } catch (e) { failed = e as Error; throw e; }
    }));
  }
  if (failed) throw failed;
  return out;
}
