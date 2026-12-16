/* Curated font families (blueprint §8.2: one sans family for the stories page, 300/400/700 only). */
import type { Config } from "./schema.ts";

export const BODY_FONTS = [
  "Poppins", "Inter", "Montserrat", "DM Sans", "Figtree", "Plus Jakarta Sans", "Work Sans", "Nunito Sans",
  "Source Sans 3", "Open Sans", "Lato", "Raleway", "Rubik", "Manrope", "Outfit", "Libre Franklin", "Mulish",
  "Roboto", "Noto Sans", "IBM Plex Sans", "Public Sans", "Karla", "Lexend", "Red Hat Display", "Barlow",
];
export const TITLE_FONTS = ["Montserrat", "Poppins", "Inter", "Oswald", "Playfair Display", "Merriweather", "Lora", "DM Serif Display", "Libre Baskerville", "Barlow Condensed", ...BODY_FONTS.filter((f) => !["Montserrat", "Poppins", "Inter"].includes(f))];
export const HAND_FONTS = ["Caveat", "Kalam", "Patrick Hand", "Shadows Into Light", "Gochi Hand", "Nanum Pen Script", "Reenie Beanie"];

const fam = (name: string, weights: number[]) =>
  "family=" + encodeURIComponent(name).replace(/%20/g, "+") + ":wght@" + [...new Set(weights)].sort((a, b) => a - b).join(";");

/* One Google Fonts request for the page: body 300/400/700, the mailer title 700 and the handwriting 600. */
export function fontsHref(cfg: Config): string {
  const want = new Map<string, number[]>();
  const add = (n: string, w: number[]) => { if (!n) return; want.set(n, [...(want.get(n) || []), ...w]); };
  add(cfg.brand.fonts.body, [300, 400, 700]);
  if (cfg.mailer.enabled) {
    add(cfg.brand.fonts.mailerTitle, [700]);
    if (cfg.mailer.scanNote) add(cfg.brand.fonts.handwriting, [600]);
  }
  return "https://fonts.googleapis.com/css2?" + [...want].map(([n, w]) => fam(n, w)).join("&") + "&display=swap";
}

export const fontStack = (name: string, fallback = 'system-ui,-apple-system,"Segoe UI",sans-serif') =>
  `"${name}",${fallback}`;
