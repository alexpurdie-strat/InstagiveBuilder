/* Fonts: the kinds of type the Details page offers, and the Google Fonts requests made from a campaign's choice.
   The lists below are the families the website scan recognizes (blueprint §8.2). */
import type { Config, FontFile } from "./schema.ts";

export const BODY_FONTS = [
  "Poppins", "Inter", "Montserrat", "DM Sans", "Figtree", "Plus Jakarta Sans", "Work Sans", "Nunito Sans",
  "Source Sans 3", "Open Sans", "Lato", "Raleway", "Rubik", "Manrope", "Outfit", "Libre Franklin", "Mulish",
  "Roboto", "Noto Sans", "IBM Plex Sans", "Public Sans", "Karla", "Lexend", "Red Hat Display", "Barlow",
];
export const TITLE_FONTS = ["Montserrat", "Poppins", "Inter", "Oswald", "Playfair Display", "Merriweather", "Lora", "DM Serif Display", "Libre Baskerville", "Barlow Condensed", ...BODY_FONTS.filter((f) => !["Montserrat", "Poppins", "Inter"].includes(f))];
export const HAND_FONTS = ["Caveat", "Kalam", "Patrick Hand", "Shadows Into Light", "Gochi Hand", "Nanum Pen Script", "Reenie Beanie"];

type Fonts = Config["brand"]["fonts"];

/* The Details page offers four kinds of type. Sans serif and Serif set every word. Bold and Script change only the
   big headlines (the gift page, the thank-you, the checkout heading and the mailer title), so the stories, forms
   and buttons stay in a plain sans that's easy to read. Add takes any other face, for every word. */
export interface TypeKind { id: "sans" | "serif" | "bold" | "script"; label: string; body: string; head: string; weight: number }
export const TYPE_KINDS: TypeKind[] = [
  { id: "sans", label: "Sans serif", body: "Inter", head: "", weight: 300 },
  { id: "serif", label: "Serif", body: "Source Serif 4", head: "", weight: 300 },
  { id: "bold", label: "Bold", body: "Inter", head: "", weight: 800 },
  { id: "script", label: "Script", body: "Inter", head: "Caveat", weight: 700 },
];
export const headFace = (f: Fonts) => f.head || f.body;
export const headWeight = (f: Fonts) => f.headWeight || 300;
/* Which kind a campaign's fonts are, or null for a face of its own (added by name or as files, or kept from an
   earlier version of the builder) */
export const typeKind = (f: Fonts): TypeKind | null =>
  (f.files?.length ? null : TYPE_KINDS.find((k) => k.body === f.body && (k.head || k.body) === headFace(f) && k.weight === headWeight(f))) || null;
export const kindFonts = (k: TypeKind) => ({ body: k.body, head: k.head, headWeight: k.weight, mailerTitle: k.head || k.body, files: [] as FontFile[] });
export const ownFonts = (family: string, files: FontFile[] = []) => ({ body: family, head: "", headWeight: 300, mailerTitle: family, files });

/* The client's own font files as @font-face rules. The runtime writes the same rules for the donor's page. */
const FORMAT: Record<string, string> = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
export const fontFormat = (path: string) => FORMAT[(path.split(".").pop() || "").toLowerCase()] || "";
export const cssName = (s: string) => String(s || "").replace(/["\\<>{};\n\r]/g, "").trim();
export function ownFacesCss(f: Fonts, url: (path: string) => string): string {
  return (f.files || []).filter((x) => fontFormat(x.path)).map((x) =>
    `@font-face{font-family:"${cssName(f.body)}";src:url("${url(x.path)}") format("${fontFormat(x.path)}");font-weight:${/^\d{1,4}( \d{1,4})?$/.test(x.weight) ? x.weight : "400"};font-style:normal;font-display:swap}`).join("\n");
}

const fam = (name: string, weights: number[]) =>
  "family=" + encodeURIComponent(name).replace(/%20/g, "+") + ":wght@" + [...new Set(weights)].sort((a, b) => a - b).join(";");

/* One Google Fonts request for the page: body 300/400/700, the headline's weight, the mailer title 700 and the
   handwriting 600. A face the campaign carries as files isn't asked for. Empty when nothing is left to ask for. */
export function fontsHref(cfg: Config): string {
  const f = cfg.brand.fonts;
  const own = f.files?.length ? f.body : null;
  const want = new Map<string, number[]>();
  const add = (n: string, w: number[]) => { if (!n || n === own) return; want.set(n, [...(want.get(n) || []), ...w]); };
  add(f.body, [300, 400, 700]);
  add(headFace(f), [headWeight(f)]);
  if (cfg.mailer.enabled) {
    add(f.mailerTitle, [700]);
    if (cfg.mailer.scanNote) add(f.handwriting, [600]);
  }
  return want.size ? "https://fonts.googleapis.com/css2?" + [...want].map(([n, w]) => fam(n, w)).join("&") + "&display=swap" : "";
}

/* One small request for the picker's tiles: each face cut down to the letters its sample shows */
export const samplesHref = (faces: { name: string; weight: number }[], text = "Ag") => {
  const want = new Map<string, number[]>();
  for (const x of faces) want.set(x.name, [...(want.get(x.name) || []), x.weight]);
  return "https://fonts.googleapis.com/css2?" + [...want].map(([n, w]) => fam(n, w)).join("&") + "&text=" + encodeURIComponent(text) + "&display=block";
};

/* One family in the weights the page asks for. Google answers 400 when it has no such family, which is how Add
   checks a name before taking it. */
export const faceHref = (name: string) => "https://fonts.googleapis.com/css2?" + fam(name, [300, 400, 700]) + "&display=swap";

export const fontStack = (name: string, fallback = 'system-ui,-apple-system,"Segoe UI",sans-serif') =>
  `"${name}",${fallback}`;
