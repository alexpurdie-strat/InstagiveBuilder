/* What a logo file is: its colors, whether it's a white (reversed) version, and which of the three logo slots it
   fits. Used for files someone drops and, on the server, for logos found on the client's site. */
import type { SiteLogo } from "./api.ts";
import { toHex, type RGB } from "./color.ts";
import { baseOf } from "./files.ts";

export function parseColor(v: string): RGB | null {
  v = v.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((c) => c + c).join("");
    if (h.length === 8) { if (parseInt(h.slice(6), 16) < 128) return null; h = h.slice(0, 6); }
    if (h.length !== 6) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    if (m[4] && (m[4].endsWith("%") ? parseFloat(m[4]) < 50 : Number(m[4]) < 0.5)) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])].map((x) => Math.max(0, Math.min(255, Math.round(x)))) as RGB;
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/.exec(v);
  if (m) {
    const h = Number(m[1]) / 360, s = Number(m[2]) / 100, l = Number(m[3]) / 100;
    const f = (n: number) => { const k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return [f(0), f(8), f(4)].map((x) => Math.round(x * 255)) as RGB;
  }
  return null;
}
export function hsl([r, g, b]: RGB): { s: number; l: number } {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2;
  const s = mx === mn ? 0 : l > 0.5 ? (mx - mn) / (2 - mx - mn) : (mx - mn) / (mx + mn);
  return { s, l };
}
export const brandable = (c: RGB) => { const { s, l } = hsl(c); return s >= 0.22 && l >= 0.14 && l <= 0.86; };

/* Fill and stroke colors of an SVG, and whether it's all white (a reversed logo) */
export function svgColors(text: string): { colors: RGB[]; light: boolean } {
  const vals: string[] = [];
  for (const m of text.matchAll(/(?:fill|stroke|stop-color)\s*[:=]\s*["']?\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|white|black)/g)) vals.push(m[1]);
  const cols = vals.map((v) => (v === "white" ? [255, 255, 255] as RGB : v === "black" ? [0, 0, 0] as RGB : parseColor(v))).filter((c): c is RGB => !!c);
  const light = cols.length > 0 && cols.every((c) => hsl(c).l > 0.9);
  return { colors: cols, light };
}

/* Pixel stats of a raster logo scaled to a small square (rgba): transparency, whether it's white-on-clear, and
   its main brand colors */
export function rasterStatsOf(px: Uint8Array | Uint8ClampedArray): { light: boolean; solid: boolean; colors: RGB[] } {
  let clear = 0, opaque = 0, light = 0;
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < px.length; i += 4) {
    const a = px[i + 3];
    if (a < 40) { clear++; continue; }
    if (a < 200) continue;
    opaque++;
    const c: RGB = [px[i], px[i + 1], px[i + 2]];
    const { s, l } = hsl(c);
    if (l > 0.88 && s < 0.2) light++;
    if (!brandable(c)) continue;
    const k = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
    const bk = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 };
    bk.n++; bk.r += c[0]; bk.g += c[1]; bk.b += c[2];
    buckets.set(k, bk);
  }
  const total = px.length / 4;
  const colors = [...buckets.values()].filter((b) => b.n >= Math.max(3, opaque * 0.04)).sort((a, b) => b.n - a.n)
    .map((b) => [Math.round(b.r / b.n), Math.round(b.g / b.n), Math.round(b.b / b.n)] as RGB);
  return { light: opaque > 0 && light / opaque > 0.8 && clear / total > 0.15, solid: clear / total < 0.02, colors };
}

/* One dropped logo file, described. stats: svgColors() for an SVG, rasterStatsOf() for anything else (or null when
   the picture couldn't be read). */
export function describeLogo(file: string, w: number, h: number, svg: boolean,
  stats: { light: boolean; solid?: boolean; colors: RGB[] } | null): SiteLogo {
  const cols = stats ? (svg ? stats.colors.filter(brandable) : stats.colors) : [];
  return { file, w, h, from: baseOf(file), shape: w && h && w / h >= 1.6 ? "wide" : "square", light: !!stats?.light, solid: !svg && !!stats?.solid,
    colors: [...new Set(cols.map(toHex))].slice(0, 4), suggest: null };
}

/* Which of the three logo slots each dropped file fits. The file name breaks ties: "white", "reversed" or
   "knockout" is the white logo; "mark", "icon" or "symbol" is the mark. */
export function assignLogoSlots(logos: SiteLogo[]): SiteLogo[] {
  const take = (role: SiteLogo["suggest"], test: (l: SiteLogo) => boolean) => {
    if (logos.some((l) => l.suggest === role)) return;
    const hit = logos.find((l) => !l.suggest && test(l));
    if (hit) hit.suggest = role;
  };
  const named = (l: SiteLogo, re: RegExp) => re.test(l.from.replace(/\.[a-z0-9]+$/i, ""));
  take("logoWhite", (l) => l.light || named(l, /white|revers|knock|(^|[-_ ])(ko|wht)([-_ ]|$)/i));
  take("mark", (l) => !l.light && named(l, /(^|[-_ ])(mark|icon|symbol|badge|favicon)([-_ ]|$)/i));
  take("logoColor", (l) => !l.light && l.shape === "wide");
  take("logoColor", (l) => !l.light);
  take("mark", (l) => !l.light && l.shape === "square");
  return logos;
}
