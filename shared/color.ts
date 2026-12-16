/* Color derivation and contrast checks (blueprint §8.1: ask for one primary, derive the rest). */
import { storyLabels, type Colors, type Config } from "./schema.ts";

export type RGB = [number, number, number];

export function parseHex(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const toHex = ([r, g, b]: RGB) =>
  "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function channel(v: number) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
export const luminance = ([r, g, b]: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

export function contrast(a: string | RGB, b: string | RGB): number {
  const A = typeof a === "string" ? parseHex(a) : a, B = typeof b === "string" ? parseHex(b) : b;
  if (!A || !B) return 1;
  const la = luminance(A), lb = luminance(B);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const WHITE: RGB = [255, 255, 255], BLACK: RGB = [0, 0, 0];

/* Link: the primary darkened about 25%, then further until it reads at 4.5:1 on white. */
export function deriveLink(primary: string): string {
  const p = parseHex(primary);
  if (!p) return primary;
  let t = 0.25, c = mix(p, BLACK, t);
  while (contrast(c, WHITE) < 4.5 && t < 0.85) { t += 0.05; c = mix(p, BLACK, t); }
  return toHex(c);
}
/* Tint: the primary at about 6% over white, for selected fills. */
export function deriveTint(primary: string): string {
  const p = parseHex(primary);
  return p ? toHex(mix(WHITE, p, 0.06)) : "#F5F5F5";
}

export interface ResolvedColors extends Colors { onPrimary: string }

export function resolveColors(cfg: Config): ResolvedColors {
  const c = { ...cfg.brand.colors };
  const d = cfg.brand.derive;
  if (d.emphasis) c.emphasis = c.primary;
  if (d.link) c.link = deriveLink(c.primary);
  if (d.tint) c.tint = deriveTint(c.primary);
  const white = contrast(c.primary, "#FFFFFF"), ink = contrast(c.primary, c.ink);
  const onPrimary = white >= 3 || white >= ink ? "#FFFFFF" : c.ink;
  return { ...c, onPrimary };
}

/* A config with everything derived filled in (colors, and story labels that follow the title): what the runtime receives. */
export function resolvedConfig(cfg: Config): Config & { brand: Config["brand"] & { colors: ResolvedColors } } {
  return {
    ...cfg,
    brand: { ...cfg.brand, colors: resolveColors(cfg) },
    storySets: cfg.storySets.map((set) => ({ ...set, stories: set.stories.map((s, i) => { const { ring, label } = storyLabels(s, i); return { ...s, ring, label }; }) })),
  };
}

export function rgba(hex: string, a: number) {
  const p = parseHex(hex) || [0, 0, 0];
  return `rgba(${p[0]},${p[1]},${p[2]},${a})`;
}
