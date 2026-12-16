/* QR code drawing: the request check and the two SVG renderings. The symbol itself comes from the `qrcode`
   package, on the server and in the browser alike. */
import type { QrReq } from "./api.ts";
import { HttpError } from "./files.ts";

/* The part of a qrcode symbol these renderers read */
export interface QrSymbol { modules: { size: number; get(row: number, col: number): number | boolean } }

const LEVELS = new Set(["L", "M", "Q", "H"]);

export function checkQr(body: any): { url: string; ink: string; level: QrReq["level"] } {
  const url = typeof body?.url === "string" ? body.url.trim() : "";
  if (!url) throw new HttpError(400, "The QR code needs a URL.");
  if (url.length > 1500) throw new HttpError(400, "That URL is too long for a printable QR code.");
  let ink = typeof body?.ink === "string" ? body.ink.trim() : "#231F20";
  if (/^#[0-9a-f]{3}$/i.test(ink)) ink = "#" + ink.slice(1).split("").map((c: string) => c + c).join("");
  if (!/^#[0-9a-f]{6}$/i.test(ink)) throw new HttpError(400, `Ink must be a #RRGGBB color, not “${body?.ink}”.`);
  const level = String(body?.level || "L").toUpperCase();
  if (!LEVELS.has(level)) throw new HttpError(400, `Error correction must be L, M, Q or H.`);
  return { url, ink: ink.toUpperCase(), level: level as QrReq["level"] };
}

/* Square modules, white background, 4-module quiet zone, one path, viewBox in modules */
export function qrSquareSvg(qr: QrSymbol, ink: string, quiet = 4, px = 370): string {
  const n = qr.modules.size, total = n + quiet * 2;
  let d = "";
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!qr.modules.get(y, x)) { x++; continue; }
      let run = 1;
      while (x + run < n && qr.modules.get(y, x + run)) run++;
      d += `M${x + quiet} ${y + quiet}h${run}v1h-${run}z`;
      x += run;
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">
<rect width="${total}" height="${total}" fill="#FFFFFF"/>
<path fill="${ink}" d="${d}"/>
</svg>
`;
}

/* Web variant: dots for data modules, rounded squares for the three finder patterns */
export function qrRoundedSvg(qr: QrSymbol, ink: string, quiet = 4, px = 370): string {
  const n = qr.modules.size, total = n + quiet * 2;
  const inFinder = (x: number, y: number) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
  let dots = "";
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      if (qr.modules.get(y, x) && !inFinder(x, y)) {
        const cx = x + quiet + 0.5, cy = y + quiet + 0.5;
        dots += `M${cx - 0.45} ${cy}a0.45 0.45 0 1 0 0.9 0a0.45 0.45 0 1 0 -0.9 0z`;
      }
  const finder = (fx: number, fy: number) => {
    const x = fx + quiet, y = fy + quiet;
    return `<rect x="${x}" y="${y}" width="7" height="7" rx="2" fill="${ink}"/>` +
      `<rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="1.4" fill="#FFFFFF"/>` +
      `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="1" fill="${ink}"/>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}">
<rect width="${total}" height="${total}" fill="#FFFFFF"/>
${finder(0, 0)}${finder(n - 7, 0)}${finder(0, n - 7)}
<path fill="${ink}" d="${dots}"/>
</svg>
`;
}

/* Where a code sits when it's printed into a piece: a centered square inside the spot, in the art's pixels */
export function qrPlacement(W: number, H: number, spot: { left: number; top: number; width: number; height: number }, modules: number) {
  if (!spot || ![spot.left, spot.top, spot.width, spot.height].every((v) => Number.isFinite(Number(v))))
    throw new HttpError(400, "spot needs left, top, width and height (percent of the piece).");
  const left = (Number(spot.left) / 100) * W, top = (Number(spot.top) / 100) * H;
  const rw = (Number(spot.width) / 100) * W, rh = (Number(spot.height) / 100) * H;
  const side = Math.round(Math.min(rw, rh));
  const need = modules + 4;
  if (side < need) throw new HttpError(400, `The QR spot is ${side} px; a ${modules}-module code with its quiet zone needs at least ${need} px (ideally ${need * 4}).`);
  let X = Math.round(left + (rw - side) / 2), Y = Math.round(top + (rh - side) / 2);
  X = Math.max(0, Math.min(W - side, X));
  Y = Math.max(0, Math.min(H - side, Y));
  return { X, Y, side };
}
