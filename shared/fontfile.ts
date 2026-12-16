/* What an uploaded font file is: its family, the weight it covers and whether it's an italic. A TrueType or
   OpenType file says so in its own tables. A WOFF or WOFF2 is packed, so its file name has to say; web kits name
   their files by weight (Family-Bold.woff2). */
import { stemOf } from "./files.ts";
import type { FontFile } from "./schema.ts";

export interface FontMeta { family: string; weight: string; italic: boolean }
export const FONT_EXT = /\.(woff2?|ttf|otf)$/i;

const WEIGHTS: [RegExp, number][] = [
  [/\b(hairline|thin)\b/, 100], [/\b(extra|ultra) ?light\b/, 200], [/\blight\b/, 300], [/\bmedium\b/, 500],
  [/\b(semi|demi) ?bold\b/, 600], [/\b(extra|ultra) ?bold\b/, 800], [/\b(black|heavy)\b/, 900], [/\bbold\b/, 700],
  [/\b(regular|normal|book|roman)\b/, 400],
];
const STYLE_WORDS = /\b(hairline|thin|(extra|ultra) ?light|light|medium|(semi|demi) ?bold|(extra|ultra) ?bold|black|heavy|bold|regular|normal|book|roman|italic|ital|oblique|variable ?font|variable|vf|wght)\b/gi;
const clean = (s: string) => s.replace(/["\\<>{};]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);

export function fontFromName(file: string): FontMeta {
  const words = stemOf(file).replace(/\[[^\]]*\]/g, " variable ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2").replace(/[_\-.,]+/g, " ");
  const low = words.toLowerCase();
  const hit = WEIGHTS.find(([re]) => re.test(low));
  return {
    family: clean(words.replace(STYLE_WORDS, " ")) || clean(words) || "Client font",
    weight: /\b(variable ?font|variable|vf|wght)\b/.test(low) ? "100 900" : String(hit ? hit[1] : 400),
    italic: /\b(italic|ital|oblique)\b/.test(low),
  };
}

/* The same facts from a TrueType or OpenType file's tables: OS/2 (weight, italic), fvar (a variable font's weight
   range) and name (the family). Null for anything else. */
function fromTables(buf: ArrayBuffer): Partial<FontMeta> | null {
  const v = new DataView(buf);
  if (v.byteLength < 12) return null;
  const magic = v.getUint32(0);
  if (magic !== 0x00010000 && magic !== 0x4f54544f && magic !== 0x74727565) return null;
  const tables = new Map<string, [number, number]>();
  for (let i = 0, o = 12, n = v.getUint16(4); i < n && o + 16 <= v.byteLength; i++, o += 16)
    tables.set(String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)), [v.getUint32(o + 8), v.getUint32(o + 12)]);
  const at = (tag: string, need: number) => { const e = tables.get(tag); return e && e[1] >= need && e[0] + e[1] <= v.byteLength ? e[0] : -1; };
  const out: Partial<FontMeta> = {};

  const os2 = at("OS/2", 64);
  if (os2 >= 0) {
    const w = v.getUint16(os2 + 4);
    if (w >= 1 && w <= 1000) out.weight = String(w);
    out.italic = (v.getUint16(os2 + 62) & 1) === 1;
  }

  const fvar = at("fvar", 16);
  if (fvar >= 0) {
    const first = fvar + v.getUint16(fvar + 4), count = v.getUint16(fvar + 8), size = v.getUint16(fvar + 10);
    for (let i = 0; i < count && size >= 20; i++) {
      const a = first + i * size;
      if (a + 20 > v.byteLength) break;
      if (v.getUint32(a) !== 0x77676874) continue; // "wght"
      const lo = Math.round(v.getInt32(a + 4) / 65536), hi = Math.round(v.getInt32(a + 12) / 65536);
      if (lo >= 1 && hi >= lo && hi <= 1000) out.weight = lo === hi ? String(lo) : `${lo} ${hi}`;
    }
  }

  const name = at("name", 6);
  if (name >= 0) {
    const count = v.getUint16(name + 2), strings = name + v.getUint16(name + 4), [, len] = tables.get("name")!;
    let best = -1, family = "";
    for (let i = 0; i < count; i++) {
      const r = name + 6 + i * 12;
      if (r + 12 > name + len) break;
      const platform = v.getUint16(r), lang = v.getUint16(r + 4), id = v.getUint16(r + 6), n = v.getUint16(r + 8), o = strings + v.getUint16(r + 10);
      if ((id !== 1 && id !== 16) || (platform !== 0 && platform !== 1 && platform !== 3) || !n || o + n > v.byteLength) continue;
      const score = (id === 16 ? 4 : 0) + (platform === 1 ? 0 : 2) + (lang === 0x409 || (platform === 1 && lang === 0) ? 1 : 0);
      if (score <= best) continue;
      let text = "";
      if (platform === 1) for (let k = 0; k < n; k++) text += String.fromCharCode(v.getUint8(o + k));
      else for (let k = 0; k + 1 < n; k += 2) text += String.fromCharCode(v.getUint16(o + k));
      if (clean(text)) { best = score; family = clean(text); }
    }
    if (family) out.family = family;
  }
  return out;
}

export function readFont(file: string, buf: ArrayBuffer): FontMeta {
  const named = fontFromName(file);
  let t: Partial<FontMeta> | null = null;
  try { t = fromTables(buf); } catch { /* a damaged file: go by its name */ }
  return { family: t?.family || named.family, weight: t?.weight || named.weight, italic: t?.italic ?? named.italic };
}

/* The files of one upload as one family: the name most of them share, one file per weight, uprights only (the
   page sets no italics) unless italics are all there is. */
export function fontSet(found: (FontMeta & { path: string })[]): { family: string; files: FontFile[] } | null {
  const upright = found.filter((f) => !f.italic);
  const use = upright.length ? upright : found;
  if (!use.length) return null;
  const votes = new Map<string, number>();
  for (const f of use) votes.set(f.family, (votes.get(f.family) || 0) + 1);
  const family = [...votes].sort((a, b) => b[1] - a[1])[0][0];
  const byWeight = new Map<string, string>();
  for (const f of use) byWeight.set(f.weight, f.path);
  return { family, files: [...byWeight].map(([weight, path]) => ({ path, weight })).sort((a, b) => parseInt(a.weight) - parseInt(b.weight)) };
}

const WEIGHT_NAMES: Record<number, string> = { 100: "Thin", 200: "Extra Light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra Bold", 900: "Black" };
export const weightLabel = (w: string) => (w.includes(" ") ? `variable, ${w.replace(" ", " to ")}` : WEIGHT_NAMES[Number(w)] ? `${WEIGHT_NAMES[Number(w)]} ${w}` : w);
