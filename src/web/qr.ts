/* QR codes in the browser: the same symbol (the `qrcode` package), the same two SVGs and file names as the server. */
import QRCode from "qrcode";
import type { BurnQrReq, QrReq, QrResult } from "../../shared/api.ts";
import { HttpError, baseName, cleanRel } from "../../shared/files.ts";
import { checkQr, qrPlacement, qrRoundedSvg, qrSquareSvg } from "../../shared/qrsvg.ts";
import type { AssetInfo } from "../../shared/schema.ts";
import { canvasOf, ctx2d, pixels, release, toBlob } from "./media.ts";
import { inProject, projectDir, projectExists, writeAsset } from "./projects.ts";
import { vfs } from "./vfs.ts";

async function hash8(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)));
  return [...d.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const opts = (level: QrReq["level"], ink: string, margin: number, width: number) =>
  ({ errorCorrectionLevel: level, margin, width, color: { dark: ink, light: "#FFFFFF" } });

export async function makeQr(slug: string, body: QrReq): Promise<QrResult> {
  const { url, ink, level } = checkQr(body);
  if (!(await projectExists(slug))) throw new HttpError(404, `No project “${slug}”.`);
  const qr = QRCode.create(url, { errorCorrectionLevel: level });
  const name = `qr-${await hash8(`${url}|${ink}|${level}`)}`;
  const dir = `${projectDir(slug)}/qr`;
  await vfs.put(`${dir}/${name}.svg`, qrSquareSvg(qr, ink));
  await vfs.put(`${dir}/${name}-rounded.svg`, qrRoundedSvg(qr, ink));
  const c = canvasOf(1200, 1200);
  await QRCode.toCanvas(c, url, opts(level, ink, 4, 1200));
  await vfs.put(`${dir}/${name}.png`, await toBlob(c, "image/png"));
  release(c);
  return { file: `qr/${name}.svg`, png: `qr/${name}.png`, rounded: `qr/${name}-rounded.svg`, version: qr.version, modules: qr.modules.size, url };
}

/* Print a square-module code into the clean art, centered in the spot */
export async function burnQr(slug: string, req: BurnQrReq): Promise<{ asset: AssetInfo }> {
  const { url, ink, level } = checkQr(req);
  const art = cleanRel(req?.img);
  const blob = await vfs.blob(inProject(slug, art));
  if (!blob) throw new HttpError(404, `No file “${art}” in the project.`);
  const spot = req.spot;
  const pic = await pixels(blob);
  try {
    const qr = QRCode.create(url, { errorCorrectionLevel: level });
    const { X, Y, side } = qrPlacement(pic.w, pic.h, spot, qr.modules.size);
    const code = canvasOf(side, side);
    // a hair over `side` so the package's floor() can't land one pixel short
    await QRCode.toCanvas(code, url, opts(level, ink, 2, side + 1e-6));
    const g = ctx2d(pic.canvas);
    g.imageSmoothingEnabled = false;
    g.drawImage(code, X, Y, side, side);
    release(code);
    const h = await hash8(`${art}|${url}|${ink}|${level}|${[spot.left, spot.top, spot.width, spot.height].join(",")}`);
    const jpeg = await toBlob(pic.canvas, "image/jpeg", 0.93);
    return { asset: await writeAsset(slug, `assets/mailer/${baseName(art)}-qr-${h}.jpg`, jpeg, { original: art }) };
  } finally {
    release(pic.canvas);
  }
}
