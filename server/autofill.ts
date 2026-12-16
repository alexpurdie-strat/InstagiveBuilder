/* Website scan for autofill: the client's name, logos, brand colors, typefaces and key links, read from their
   public homepage and its stylesheets. Plain requests with an honest client name; a site that refuses them is
   reported as blocked and left alone, and staff set the brand by hand. Nothing is applied here: the builder shows
   every finding for review. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ScanSiteReq, SiteColor, SiteFont, SiteLink, SiteLogo, SiteScan } from "../shared/api.ts";
import { toHex, type RGB } from "../shared/color.ts";
import { decodeEntities } from "../shared/extract.ts";
import { BODY_FONTS, TITLE_FONTS } from "../shared/fonts.ts";
import { run } from "./pipeline.ts";
import { HttpError, projectDir, registerAsset, toRel } from "./projects.ts";

const UA = "Mozilla/5.0 (compatible; InstagiveBuilder/0.1)";

interface Got { status: number; url: string; type: string; buf: Buffer }
async function get(url: string, accept: string, max: number, ms = 10000): Promise<Got> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "en-US,en;q=0.8" }, redirect: "follow", signal: ctl.signal });
    const len = Number(r.headers.get("content-length") || 0);
    if (len > max) throw new Error(`too large (${Math.round(len / 1024)} KB)`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > max) throw new Error(`too large (${Math.round(buf.length / 1024)} KB)`);
    return { status: r.status, url: r.url || url, type: (r.headers.get("content-type") || "").toLowerCase(), buf };
  } catch (e: any) {
    throw new Error(e?.name === "AbortError" ? "timed out" : e?.cause?.code || e?.message || String(e));
  } finally {
    clearTimeout(t);
  }
}

/* ---------- HTML ---------- */

interface Tag { name: string; a: Record<string, string>; at: number }
function attrs(s: string): Record<string, string> {
  const a: Record<string, string> = {};
  for (const m of s.matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) a[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return a;
}
const tagsIn = (html: string): Tag[] =>
  [...html.matchAll(/<([a-zA-Z][\w:-]*)(\s[^>]*?)?\s*\/?>/g)].map((m) => ({ name: m[1].toLowerCase(), a: attrs(m[2] || ""), at: m.index! }));
const textOf = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const abs = (u: string | undefined, base: string) => {
  if (!u || /^(javascript|mailto|tel):/i.test(u)) return null;
  try { return new URL(u.trim(), base).href; } catch { return null; }
};

/* ---------- colors ---------- */

function parseColor(v: string): RGB | null {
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
function hsl([r, g, b]: RGB): { s: number; l: number } {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2;
  const s = mx === mn ? 0 : l > 0.5 ? (mx - mn) / (2 - mx - mn) : (mx - mn) / (mx + mn);
  return { s, l };
}
const brandable = (c: RGB) => { const { s, l } = hsl(c); return s >= 0.22 && l >= 0.14 && l <= 0.86; };
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;

class Palette {
  private list: { c: RGB; w: number; from: Set<string> }[] = [];
  add(c: RGB | null, w: number, from: string) {
    if (!c || w <= 0 || !brandable(c)) return;
    this.list.push({ c, w, from: new Set([from]) });
  }
  top(n: number): SiteColor[] {
    const clusters: { c: RGB; w: number; from: Set<string>; best: number }[] = [];
    for (const x of [...this.list].sort((a, b) => b.w - a.w)) {
      const hit = clusters.find((k) => dist(k.c, x.c) < 34);
      if (hit) { hit.w += x.w; x.from.forEach((f) => hit.from.add(f)); } else clusters.push({ c: x.c, w: x.w, from: new Set(x.from), best: x.w });
    }
    clusters.sort((a, b) => b.w - a.w);
    const max = clusters[0]?.w || 1;
    return clusters.slice(0, n).map((k) => ({ hex: toHex(k.c), score: Math.round((k.w / max) * 100) / 100, from: [...k.from].slice(0, 4) }));
  }
}

/* ---------- fonts ---------- */

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-\w+|-apple-system|blinkmacsystemfont|inherit|initial|unset|revert|var\(.*)$/i;
const ICONS = /awesome|icomoon|icon|glyph|dashicons|material symbols|material icons|slick|swiper|fontello|eicons|elementor|socicon|ionicons|feather/i;
const SYSTEM = /^(arial|helvetica|helvetica neue|segoe ui|roboto|times|times new roman|georgia|verdana|tahoma|trebuchet ms|apple color emoji|segoe ui emoji|noto color emoji)$/i;
const GOOGLE_KNOWN = new Set([...BODY_FONTS, ...TITLE_FONTS, "Jost", "EB Garamond", "Archivo", "Archivo Narrow", "Josefin Sans", "Cabin", "Quicksand", "Oswald", "PT Sans", "PT Serif", "Crimson Text", "Cormorant Garamond", "Bitter", "Arvo", "Hind", "Assistant", "Heebo", "Questrial", "Sora", "Urbanist", "Albert Sans", "Be Vietnam Pro", "Space Grotesk", "Instrument Sans", "Onest", "Hanken Grotesk", "Schibsted Grotesk", "Bricolage Grotesque", "Fraunces", "Libre Caslon Text", "Source Serif 4", "Noto Serif", "Roboto Slab", "Roboto Condensed", "Barlow Semi Condensed", "Titillium Web", "Exo 2", "Ubuntu", "Catamaran", "Prompt", "Kanit", "Overpass", "Asap", "Signika", "Varela Round", "Nunito", "Mukta", "Encode Sans", "Sarabun", "Archivo Black", "Anton", "Bebas Neue", "Alegreya", "Alegreya Sans", "Spectral", "Literata"].map((f) => f.toLowerCase()));
/* Licensed families staff often meet on nonprofit sites, and the Google family closest in feel */
const NEAREST: [RegExp, string][] = [
  [/gotham/, "Montserrat"], [/proxima/, "Figtree"], [/avenir/, "Nunito Sans"], [/futura/, "Jost"], [/brandon/, "Raleway"],
  [/gibson/, "Figtree"], [/museo sans/, "Mulish"], [/freight ?sans/, "Source Sans 3"], [/freight ?(text|big|display)/, "Playfair Display"],
  [/trade gothic/, "Archivo Narrow"], [/\bdin\b|din next|din pro/, "Barlow"], [/gill sans/, "Lato"], [/myriad/, "Source Sans 3"],
  [/sofia pro/, "Outfit"], [/circular/, "DM Sans"], [/graphik|aktiv|neue haas|akzidenz|helvetica|arial/, "Inter"], [/univers/, "Roboto"],
  [/frutiger|segoe/, "Open Sans"], [/whitney|benton|franklin/, "Libre Franklin"], [/national|public/, "Public Sans"],
  [/tt commons|commons/, "Plus Jakarta Sans"], [/filson|nunito/, "Nunito Sans"], [/mrs eaves|baskerville/, "Libre Baskerville"],
  [/garamond/, "EB Garamond"], [/georgia|times|minion|caslon/, "Lora"], [/canela|tiempos|publico|chronicle/, "Playfair Display"],
  [/acumin|interstate/, "Work Sans"], [/omnes|vag/, "Nunito"], [/effra|calibre|apercu|gt walsheim|gt america/, "Inter"],
];
function fontFor(name: string, googleSeen: Set<string>): SiteFont {
  const key = name.toLowerCase().replace(/[-_]/g, " ").replace(/\b(pro|std|web|webfont|regular|book|bold|light|medium|ssm|a|b|\d+)\b/g, "").replace(/\s+/g, " ").trim();
  const google = googleSeen.has(name.toLowerCase()) || GOOGLE_KNOWN.has(name.toLowerCase());
  if (google) {
    const canon = [...BODY_FONTS, ...TITLE_FONTS].find((f) => f.toLowerCase() === name.toLowerCase()) || name;
    return { name, use: canon, google: true };
  }
  const near = NEAREST.find(([re]) => re.test(key));
  return { name, use: near ? near[1] : "Inter", google: false };
}

/* ---------- logos ---------- */

interface Cand { url?: string; svg?: string; from: string; score: number }

function sniff(buf: Buffer, type: string): string | null {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
  if (buf.subarray(0, 4).toString() === "GIF8") return "gif";
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "webp";
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return "ico";
  const head = buf.subarray(0, 512).toString("utf8").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg\b/i.test(head) || type.includes("svg")) return "svg";
  return null;
}

/* Fill and stroke colors of an SVG, and whether it's all white (a reversed logo) */
function svgColors(text: string): { colors: RGB[]; light: boolean } {
  const vals: string[] = [];
  for (const m of text.matchAll(/(?:fill|stroke|stop-color)\s*[:=]\s*["']?\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|white|black)/g)) vals.push(m[1]);
  const cols = vals.map((v) => (v === "white" ? [255, 255, 255] as RGB : v === "black" ? [0, 0, 0] as RGB : parseColor(v))).filter((c): c is RGB => !!c);
  const light = cols.length > 0 && cols.every((c) => hsl(c).l > 0.9);
  return { colors: cols, light };
}

/* Pixel stats of a raster logo: transparency, whether it's white-on-clear, and its main brand colors */
async function rasterStats(file: string): Promise<{ light: boolean; solid: boolean; colors: RGB[] } | null> {
  const tmp = `${file}.rgba`;
  try {
    await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-i", file, "-vf", "scale=48:48,format=rgba", "-frames:v", "1", "-f", "rawvideo", tmp]);
    const px = await fs.promises.readFile(tmp);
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
  } catch {
    return null;
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

/* ---------- logo files someone dropped ---------- */

/* POST /api/projects/:slug/logo-info { paths }: what each uploaded logo file is (wide or square, a white version,
   its colors) and which of the three logo slots it fits, by the same rules as the site scan. The file name
   breaks ties: "white", "reversed" or "knockout" is the white logo; "mark", "icon" or "symbol" is the mark. */
export async function logoInfo(slug: string, body: any): Promise<{ logos: SiteLogo[] }> {
  const paths: string[] = (Array.isArray(body?.paths) ? body.paths : []).filter((p: unknown) => typeof p === "string").slice(0, 12);
  const logos: SiteLogo[] = [];
  for (const rel of paths) {
    try {
      const asset = await registerAsset(slug, rel);
      const file = path.join(projectDir(slug), asset.path);
      const w = asset.w || 0, h = asset.h || 0;
      let light = false, solid = false, cols: RGB[] = [];
      if (/\.svg$/i.test(file)) { const s = svgColors(await fs.promises.readFile(file, "utf8")); light = s.light; cols = s.colors.filter(brandable); }
      else { const s = await rasterStats(file); if (s) { light = s.light; solid = s.solid; cols = s.colors; } }
      logos.push({ file: asset.path, w, h, from: path.basename(file), shape: w && h && w / h >= 1.6 ? "wide" : "square", light, solid,
        colors: [...new Set(cols.map(toHex))].slice(0, 4), suggest: null });
    } catch { /* not a readable image: skip it */ }
  }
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
  return { logos };
}

/* ---------- the scan ---------- */

export async function scanSite(slug: string, body: ScanSiteReq): Promise<SiteScan> {
  let start = String(body?.url || "").trim();
  if (!start) throw new HttpError(400, "Enter the client's website address.");
  if (!/^https?:\/\//i.test(start)) start = "https://" + start;
  try { new URL(start); } catch { throw new HttpError(400, `“${body.url}” isn't a web address.`); }

  const notes: string[] = [];
  const out: SiteScan = { url: start, blocked: null, name: null, shortName: null, logos: [], colors: [], fonts: { body: null, title: null, found: [] }, links: [], notes };

  let html = "";
  try {
    const r = await get(start, "text/html,application/xhtml+xml", 6_000_000, 12000);
    out.url = r.url;
    html = r.buf.toString("utf8");
    const site = new URL(r.url).host;
    const challenge = /cf-browser-verification|challenge-platform|cf_chl_|Just a moment\.\.\.|Attention Required!|Access Denied|captcha-delivery|px-captcha|Request unsuccessful\. Incapsula/i.test(html) && html.length < 60000;
    if (challenge || [401, 403, 429].includes(r.status)) {
      out.blocked = `${site} blocks automated visits, so Instagive can’t read it. Add the client’s logos and colors in the Client brand step.`;
      return out;
    }
    if (r.status >= 400) {
      out.blocked = `${site} answered with an error (HTTP ${r.status}). Check the address and scan again.`;
      return out;
    }
  } catch (e: any) {
    out.blocked = `Couldn’t reach ${new URL(start).host} (${e.message}). Check the address and scan again.`;
    return out;
  }
  const base = out.url;
  const host = new URL(base).hostname.replace(/^www\./, "");

  /* split out structured data, styles and scripts before reading tags */
  const ld: any[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const j = JSON.parse(m[1].trim()); (Array.isArray(j) ? j : [j]).forEach((x) => ld.push(...(x?.["@graph"] || [x]))); } catch { /* not JSON */ }
  }
  const css: { text: string; from: string }[] = [];
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) css.push({ text: m[1], from: "page styles" });
  const clean = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ");
  const tags = tagsIn(clean);
  const headerEnd = (() => {
    const h = clean.search(/<\/header>/i);
    if (h > 0) return h;
    const main = clean.search(/<main\b/i);
    return main > 0 ? main : clean.length * 0.25;
  })();
  const meta = (k: string) => tags.find((t) => t.name === "meta" && (t.a.name || t.a.property || "").toLowerCase() === k)?.a.content?.trim() || null;

  /* name */
  const org = ld.find((x) => /organization|ngo|corporation|localbusiness|charity|foundation/i.test(String(x?.["@type"] || "")));
  const title = textOf(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(clean)?.[1] || "");
  const titleName = title.split(/\s+[|–—•·:-]\s+/).map((s) => s.trim()).filter((s) => s && !/^(home|homepage|home page|welcome|official site|official website)$/i.test(s)).pop() || null;
  /* the display name the site uses for itself, ahead of the formal name in structured data (story headers fit ~24 characters) */
  const formal = typeof org?.name === "string" ? org.name.trim() : null;
  out.name = meta("og:site_name") || formal || meta("application-name") || titleName;
  const alt = (typeof org?.alternateName === "string" && org.alternateName) || meta("apple-mobile-web-app-title") || meta("og:site_name");
  if (alt && out.name && alt.length < out.name.length && alt !== out.name) out.shortName = alt.trim();

  /* links */
  const anchors = [...clean.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => {
    const a = attrs(m[1]);
    return { href: abs(a.href, base), text: textOf(m[2]) || a["aria-label"] || a.title || "", at: m.index! };
  }).filter((x) => x.href);
  const pick = (kind: SiteLink["kind"], re: RegExp, preferHeader = false) => {
    const hits = anchors.filter((x) => re.test(x.text.trim()));
    const hit = (preferHeader && hits.find((x) => x.at < headerEnd)) || hits[0];
    if (hit && !out.links.some((l) => l.url === hit.href)) out.links.push({ kind, label: hit.text.trim().slice(0, 60), url: hit.href! });
  };
  pick("donate", /^(donate|donate now|donate today|give|give now|give today|make a (gift|donation)|give monthly)$/i, true);
  pick("contact", /^contact( us)?$/i);
  pick("ways", /^(other )?ways to (give|help)$/i);
  pick("policy", /^privacy( policy| statement| notice)?$|^terms( of use| and conditions| & conditions)?$/i);
  pick("faq", /\bfaqs?\b|frequently asked/i);

  /* stylesheets: inline, linked (up to six, site's own first) and Google Fonts families */
  const googleSeen = new Set<string>();
  const sheetUrls: string[] = [];
  const noteGoogle = (href: string) => {
    try {
      const u = new URL(href);
      for (const f of u.searchParams.getAll("family")) for (const part of f.split("|")) {
        const n = part.split(":")[0].replace(/\+/g, " ").trim();
        if (n) googleSeen.add(n.toLowerCase());
      }
    } catch { /* ignore */ }
  };
  for (const t of tags) {
    if (t.name !== "link") continue;
    const rel = (t.a.rel || "").toLowerCase();
    const href = abs(t.a.href, base);
    if (!href) continue;
    if (/fonts\.googleapis\.com/.test(href)) { noteGoogle(href); continue; }
    if (rel.includes("stylesheet") || (rel.includes("preload") && t.a.as === "style")) sheetUrls.push(href);
  }
  const IMPORT = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^"')\s;]+))/g;
  for (const c of css) for (const m of c.text.matchAll(IMPORT)) {
    const h = abs(m[1] || m[2] || m[3], base);
    if (h && /fonts\.googleapis/.test(h)) noteGoogle(h); else if (h) sheetUrls.push(h);
  }
  const own = (u: string) => new URL(u).hostname.replace(/^www\./, "").endsWith(host);
  const vendor = /bootstrap|font-?awesome|jquery|slick|swiper|wp-includes|block-library|cookie|onetrust|animate\.|aos\.|lightbox|fancybox/i;
  const ordered = [...new Set(sheetUrls)].sort((a, b) => Number(vendor.test(a)) - Number(vendor.test(b)) || Number(own(b)) - Number(own(a))).slice(0, 6);
  const fetched = await Promise.all(ordered.map(async (u) => {
    try {
      const r = await get(u, "text/css,*/*;q=0.1", 2_000_000, 9000);
      return r.status < 400 ? { text: r.buf.toString("utf8"), from: own(u) ? "site styles" : new URL(u).hostname } : null;
    } catch { return null; }
  }));
  for (const f of fetched) if (f) css.push(f);
  for (const c of css) for (const m of c.text.matchAll(IMPORT)) { const h = m[1] || m[2] || m[3]; if (/fonts\.googleapis/.test(h)) noteGoogle(h); }
  if (ordered.length && !fetched.some(Boolean)) notes.push("The site's stylesheets didn't load, so colors and fonts may be incomplete.");

  /* colors and fonts from CSS rules */
  const pal = new Palette();
  const vars = new Map<string, string>();
  const fontScore = { body: new Map<string, number>(), title: new Map<string, number>() };
  const addFont = (which: "body" | "title", v: string, w: number) => {
    const first = v.split(",")[0].replace(/["']/g, "").replace(/!important/, "").trim();
    if (!first || GENERIC.test(first) || ICONS.test(first)) return;
    fontScore[which].set(first, (fontScore[which].get(first) || 0) + w);
  };
  for (const c of css) {
    const text = c.text.replace(/\/\*[\s\S]*?\*\//g, " ");
    for (const m of text.matchAll(/@font-face\s*\{[^}]*font-family\s*:\s*["']?([^;"'}]+)/gi)) if (!ICONS.test(m[1])) out.fonts.found.push(m[1].trim());
    for (const m of text.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().toLowerCase();
      if (sel.startsWith("@font-face") || sel.includes("@keyframes")) continue;
      for (const d of m[2].split(";")) {
        const i = d.indexOf(":");
        if (i < 0) continue;
        const prop = d.slice(0, i).trim().toLowerCase();
        let val = d.slice(i + 1).trim();
        if (prop.startsWith("--")) vars.set(prop, val);
        const ref = /^var\((--[\w-]+)/.exec(val);
        if (ref && vars.has(ref[1])) val = vars.get(ref[1])!;
        if (prop === "font-family" || prop === "font" || (prop.startsWith("--") && /font|family|typeface/.test(prop))) {
          const fam = prop === "font" ? val.replace(/^.*?\d(?:px|rem|em|%)(?:\/[\d.]+\w*)?\s+/, "") : val;
          if (/(^|[\s,])(body|html|p)($|[\s,:.])/.test(sel) || /body|base|text|sans|primary/.test(prop)) addFont("body", fam, prop.startsWith("--") ? 2 : 3);
          if (/\bh[1-3]\b|title|heading|headline|display/.test(sel) || /head|display|title|serif/.test(prop)) addFont("title", fam, prop.startsWith("--") ? 2 : 3);
          if (!prop.startsWith("--")) { addFont("body", fam, 0.2); addFont("title", fam, 0.1); }
        }
        const cols = val.match(COLOR_RE);
        if (!cols) continue;
        let w = 0.4, from = "site styles";
        if (prop.startsWith("--")) {
          if (/primary|brand/.test(prop)) { w = 8; from = "brand variables"; }
          else if (/accent|theme|main|cta|donate|highlight|secondary|key/.test(prop)) { w = 4; from = "brand variables"; }
          else w = 0.6;
        } else if (/^background(-color)?$|^fill$/.test(prop) && /btn|button|donate|cta|give|primary|accent/.test(sel)) { w = 5; from = "buttons"; }
        else if (/^border(-color)?$/.test(prop) && /btn|button|donate|cta/.test(sel)) { w = 2; from = "buttons"; }
        else if (prop === "color" && (/(^|[\s,>+~])a($|[\s,:.[])/.test(sel) || /link/.test(sel))) { w = 2; from = "links"; }
        else if (prop === "color" && /\bh[1-3]\b|title|heading|headline/.test(sel)) { w = 1.5; from = "headings"; }
        else if (/^background/.test(prop) && /header|nav|footer|hero|banner/.test(sel)) { w = 1.2; from = "header and footer"; }
        for (const col of cols) pal.add(parseColor(col), w, from);
      }
    }
  }
  pal.add(parseColor(meta("theme-color") || ""), 6, "theme color");
  pal.add(parseColor(meta("msapplication-tilecolor") || ""), 3, "theme color");
  for (const t of tags) if (t.a.style) for (const col of t.a.style.match(COLOR_RE) || []) pal.add(parseColor(col), 0.5, "page styles");

  const bestFont = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const bodyName = bestFont(fontScore.body), titleName2 = bestFont(fontScore.title) || bodyName;
  out.fonts.found = [...new Set([...out.fonts.found, ...[...googleSeen].map((g) => g.replace(/\b\w/g, (c) => c.toUpperCase()))])].slice(0, 8);
  if (bodyName && !SYSTEM.test(bodyName)) out.fonts.body = fontFor(bodyName, googleSeen);
  if (titleName2 && !SYSTEM.test(titleName2)) out.fonts.title = fontFor(titleName2, googleSeen);
  for (const f of [out.fonts.body, out.fonts.title]) {
    if (f && !f.google && !notes.some((n) => n.includes(f.name))) notes.push(`The site uses ${f.name}, a licensed typeface the page can't load. ${f.use} is the closest Google Fonts match; check it with the client.`);
  }

  /* logo candidates */
  const cands: Cand[] = [];
  const orgName = (out.name || "").toLowerCase();
  const ldLogo = org?.logo?.url || org?.logo?.contentUrl || (typeof org?.logo === "string" ? org.logo : null);
  if (ldLogo) cands.push({ url: abs(ldLogo, base) || undefined, from: "site's structured data", score: 6 });
  for (const t of tags) {
    if (t.name !== "img") continue;
    const src = t.a.src && !t.a.src.startsWith("data:image/gif") ? t.a.src : t.a["data-src"] || t.a["data-lazy-src"] || (t.a.srcset || "").split(",").pop()?.trim().split(/\s+/)[0];
    const hint = `${t.a.class || ""} ${t.a.id || ""} ${t.a.alt || ""} ${(src || "").split("/").pop()}`.toLowerCase();
    if (!/logo|brand|wordmark/.test(hint) && !(orgName && (t.a.alt || "").toLowerCase().includes(orgName) && t.at < headerEnd)) continue;
    if (/partner|sponsor|award|seal|badge|charity ?navigator|guidestar|candid|bbb/.test(hint)) continue;
    cands.push({ url: abs(src, base) || undefined, from: t.at < headerEnd ? "site header" : "page", score: 4 + (t.at < headerEnd ? 3 : 0) + (/white|reverse|light|knock/.test(hint) ? 0.5 : 0) });
  }
  for (const m of clean.matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi)) {
    const before = clean.slice(Math.max(0, m.index! - 400), m.index!).toLowerCase();
    const own = m[1].toLowerCase();
    if (!/logo|brand|wordmark/.test(own) && !/class=["'][^"']*(logo|brand)[^"']*["'][^<]*$/.test(before) && !/aria-label=["'][^"']*(logo|home)[^"']*["'][^<]*$/.test(before)) continue;
    if (/<use\b/i.test(m[2]) && !/<path\b/i.test(m[2])) continue;
    if ((m[2].match(/<(path|polygon|rect|circle|ellipse)\b/gi) || []).length < 2) continue;
    let svg = m[0];
    if (!/xmlns=/.test(svg)) svg = svg.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    cands.push({ svg, from: m.index! < headerEnd ? "site header (inline SVG)" : "page (inline SVG)", score: 4 + (m.index! < headerEnd ? 3 : 0) });
    if (cands.filter((c) => c.svg).length >= 3) break;
  }
  for (const t of tags) {
    if (t.name !== "link") continue;
    const rel = (t.a.rel || "").toLowerCase();
    const href = abs(t.a.href, base);
    if (!href) continue;
    if (rel.includes("apple-touch-icon")) cands.push({ url: href, from: "app icon", score: 3 });
    else if (/\bicon\b/.test(rel) && !rel.includes("mask")) {
      const size = Math.max(0, ...(t.a.sizes || "").split(/\s+/).map((s) => parseInt(s, 10) || 0));
      cands.push({ url: href, from: "favicon", score: /\.svg(\?|$)/.test(href) || t.a.type === "image/svg+xml" ? 3 : size >= 96 ? 2 : 0.5 });
    }
  }
  if (!cands.some((c) => c.from === "favicon")) cands.push({ url: new URL("/favicon.ico", base).href, from: "favicon", score: 0.3 });

  const seen = new Set<string>();
  const uniq = cands.filter((c) => c.url || c.svg).filter((c) => { const k = c.url || c.svg!.slice(0, 400); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.score - a.score).slice(0, 8);
  const dir = path.join(projectDir(slug), "uploads", "site");
  await fs.promises.mkdir(dir, { recursive: true });
  const hashes = new Set<string>();
  const logoCols: { c: RGB; w: number }[] = [];
  const results = await Promise.all(uniq.map(async (c, i) => {
    try {
      let buf: Buffer, type = "";
      if (c.svg) buf = Buffer.from(c.svg, "utf8");
      else if (c.url!.startsWith("data:")) {
        const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(c.url!);
        if (!m) return null;
        type = m[1]; buf = m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]), "utf8");
      } else {
        const r = await get(c.url!, "image/avif,image/webp,image/svg+xml,image/*;q=0.8", 4_000_000, 9000);
        if (r.status >= 400) return null;
        buf = r.buf; type = r.type;
      }
      const ext = sniff(buf, type);
      if (!ext) return null;
      const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 8);
      if (hashes.has(hash)) return null;
      hashes.add(hash);
      let file = path.join(dir, `${host.replace(/[^a-z0-9.-]/gi, "")}-${hash}.${ext === "ico" ? "png" : ext}`);
      if (ext === "ico") {
        const tmp = file.replace(/\.png$/, ".ico");
        await fs.promises.writeFile(tmp, buf);
        try { await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-i", tmp, "-frames:v", "1", file]); } finally { await fs.promises.rm(tmp, { force: true }); }
      } else await fs.promises.writeFile(file, buf);
      const asset = await registerAsset(slug, toRel(slug, file));
      const w = asset.w || 0, h = asset.h || 0;
      if ((w && w < 32) || (h && h < 32)) { await fs.promises.rm(file, { force: true }); return null; }
      let light = false, solid = false, cols: RGB[] = [];
      if (ext === "svg") { const s = svgColors(buf.toString("utf8")); light = s.light; cols = s.colors.filter(brandable); }
      else { const s = await rasterStats(file); if (s) { light = s.light; solid = s.solid; cols = s.colors; } }
      const logo: SiteLogo = {
        file: asset.path, w, h, from: c.from, shape: w && h && w / h >= 1.6 ? "wide" : "square", light, solid,
        colors: [...new Set(cols.map(toHex))].slice(0, 4), suggest: null,
      };
      if (c.score >= 4) cols.slice(0, 2).forEach((col, k) => logoCols.push({ c: col, w: k ? 3 : 7 }));
      return { logo, score: c.score - i * 0.01 };
    } catch { return null; }
  }));
  const logos = results.filter((x): x is { logo: SiteLogo; score: number } => !!x).sort((a, b) => b.score - a.score);
  const take = (role: SiteLogo["suggest"], test: (l: SiteLogo) => boolean) => {
    const hit = logos.find((x) => !x.logo.suggest && test(x.logo));
    if (hit) hit.logo.suggest = role;
  };
  take("logoColor", (l) => !l.light && l.shape === "wide" && !/favicon|app icon/.test(l.from));
  take("logoColor", (l) => !l.light && !/favicon|app icon/.test(l.from));
  take("mark", (l) => !l.light && l.shape === "square" && !l.solid && Math.min(l.w, l.h) >= 96);
  take("mark", (l) => !l.light && l.shape === "square" && Math.min(l.w, l.h) >= 120);
  take("logoWhite", (l) => l.light);
  out.logos = logos.map((x) => x.logo);
  for (const { c, w } of logoCols) pal.add(c, w, "logo");
  out.colors = pal.top(6);

  if (!out.logos.some((l) => l.suggest === "logoColor")) notes.push("No logo was found on the page. Ask the client for their logo files.");
  if (!out.logos.some((l) => l.light)) notes.push("The site has no white (reversed) logo. Ask the client for one; the mailer splash uses it.");
  const mark = out.logos.find((l) => l.suggest === "mark");
  if (mark?.solid) notes.push("The compact mark has a solid background. A transparent version from the client will sit better over video.");
  if (!out.colors.length) notes.push("No brand color stood out. Take it from the client's brand guide.");
  return out;
}
