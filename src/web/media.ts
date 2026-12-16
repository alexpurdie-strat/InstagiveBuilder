/* Pictures in the browser: decode, measure, read pixels, write PNG and JPEG. The server leaves these jobs to
   ffmpeg and ffprobe. */
import type { SiteLogo } from "../../shared/api.ts";
import type { AssetInfo } from "../../shared/schema.ts";
import { assetKind, svgSize } from "../../shared/files.ts";
import { assignLogoSlots, describeLogo, rasterStatsOf, svgColors } from "../../shared/logos.ts";

export function canvasOf(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
export const ctx2d = (c: HTMLCanvasElement, readBack = false) => {
  const g = c.getContext("2d", readBack ? { willReadFrequently: true } : undefined);
  if (!g) throw new Error("This browser wouldn’t open a drawing surface. Close some tabs and try again.");
  return g;
};
export function toBlob(c: HTMLCanvasElement | OffscreenCanvas, type: "image/png" | "image/jpeg", quality?: number): Promise<Blob> {
  if ("convertToBlob" in c) return c.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("The browser couldn’t write the picture."))), type, quality));
}
/* Hand the canvas memory back right away: Safari keeps a tight budget */
export const release = (c: HTMLCanvasElement) => { c.width = 0; c.height = 0; };

/* A picture file, decoded. Falls back to an <img> for types createImageBitmap won't take (SVG among them). */
export async function decode(blob: Blob): Promise<{ w: number; h: number; draw(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void; close(): void }> {
  if (!/svg/.test(blob.type)) {
    try {
      const bmp = await createImageBitmap(blob);
      return { w: bmp.width, h: bmp.height, draw: (g, x, y, w, h) => g.drawImage(bmp, x, y, w, h), close: () => bmp.close() };
    } catch { /* try the element */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("The browser can’t read this picture.")); img.src = url; });
    return { w: img.naturalWidth, h: img.naturalHeight, draw: (g, x, y, w, h) => g.drawImage(img, x, y, w, h), close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/* A picture as RGBA pixels, at its own size or squeezed to w × h */
export async function pixels(blob: Blob, w?: number, h?: number): Promise<{ w: number; h: number; data: ImageData; canvas: HTMLCanvasElement }> {
  const pic = await decode(blob);
  try {
    const W = w || pic.w, H = h || pic.h;
    if (!W || !H) throw new Error("The picture has no size.");
    const c = canvasOf(W, H), g = ctx2d(c, true);
    pic.draw(g, 0, 0, W, H);
    return { w: W, h: H, data: g.getImageData(0, 0, W, H), canvas: c };
  } finally {
    pic.close();
  }
}

/* What registerAsset records about a file */
export async function measure(rel: string, blob: Blob): Promise<{ kind: AssetInfo["kind"]; w?: number; h?: number; duration?: number }> {
  const kind = assetKind(rel);
  try {
    if (kind === "svg") {
      const s = svgSize(await blob.slice(0, 16384).text());
      return s ? { kind, w: s.w, h: s.h } : { kind };
    }
    if (kind === "image") {
      const pic = await decode(blob);
      try { return { kind, w: pic.w, h: pic.h }; } finally { pic.close(); }
    }
    if (kind === "video") {
      const { probeVideo } = await import("./video.ts");
      const p = (await probeVideo(blob)).probe;
      return { kind, w: p.width || undefined, h: p.height || undefined, duration: p.duration || undefined };
    }
  } catch (e) {
    console.warn(`[instagive] couldn't measure ${rel}: ${(e as Error).message}`);
  }
  return { kind };
}

/* Dropped logo files, described and given a slot: the same rules as the server's logo-info */
export async function logoInfo(read: (rel: string) => Promise<{ blob: Blob; w: number; h: number; path: string } | null>, paths: string[]): Promise<{ logos: SiteLogo[] }> {
  const logos: SiteLogo[] = [];
  for (const rel of (Array.isArray(paths) ? paths : []).filter((p) => typeof p === "string").slice(0, 12)) {
    try {
      const f = await read(rel);
      if (!f) continue;
      const svg = /\.svg$/i.test(f.path);
      let stats: ReturnType<typeof rasterStatsOf> | ReturnType<typeof svgColors> | null = null;
      if (svg) stats = svgColors(await f.blob.text());
      else {
        try { const p = await pixels(f.blob, 48, 48); stats = rasterStatsOf(p.data.data); release(p.canvas); } catch { stats = null; }
      }
      logos.push(describeLogo(f.path, f.w, f.h, svg, stats));
    } catch { /* not a readable picture: skip it */ }
  }
  return { logos: assignLogoSlots(logos) };
}
