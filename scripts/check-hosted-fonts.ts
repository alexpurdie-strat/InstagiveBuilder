/* Run after `vite build --mode pages`. The hosted build is public and isn't an RKD site, so it must neither serve a
   font file from its own address nor load RKD's licensed webfonts from RKD's files: those load in the local builder
   only (src/main.tsx). A client's font files stay in the visitor's browser. This fails the build, and with it the
   publish, when a font file gets into the build or a font is taken from anywhere but Google Fonts. */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const DIST = join(import.meta.dirname, "..", "dist");
/* the font files the build may carry: pdf.js's stand-ins for the standard PDF faces (Liberation, SIL Open Font License) */
const OWN_FONT_DIRS = ["pdfjs/standard_fonts/"];
/* where a built file may take a font from: Google Fonts, whose faces are open-licensed */
const ALLOWED = [/^https:\/\/fonts\.(googleapis|gstatic)\.com\//];
/* RKD's webfont host, which must not be named at all: not in a stylesheet, nor as a string a script could load */
const RKD_FONT_HOST = "website-files.com";

const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/i;
const TEXT_FILE = /\.(css|js|mjs|html|json|svg|txt|map)$/i;
const FONT_URL = /url\(\s*["']?((?:https?:)?\/\/[^"')\s]+\.(?:woff2?|ttf|otf|eot))\b/gi;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

let files: string[];
try { files = walk(DIST); } catch { console.error("No dist/ to check. Run `npm run build:pages` first."); process.exit(1); }

const problems: string[] = [];
for (const file of files) {
  const rel = relative(DIST, file).split("\\").join("/");
  if (FONT_FILE.test(rel)) {
    if (!OWN_FONT_DIRS.some((d) => rel.startsWith(d))) problems.push(`${rel}: a font file in the hosted build`);
    continue;
  }
  if (!TEXT_FILE.test(rel)) continue;
  const text = readFileSync(file, "utf8");
  if (text.includes(RKD_FONT_HOST)) problems.push(`${rel}: names ${RKD_FONT_HOST}, where RKD's licensed fonts are`);
  for (const m of text.matchAll(FONT_URL)) if (!ALLOWED.some((a) => a.test(m[1]))) problems.push(`${rel}: loads a font file from ${m[1]}`);
  /* a font written into a stylesheet or script as data is a font file served from here too. (pdf.js builds
     `data:font/opentype;base64,${…}` at run time from the PDF being read; that holds no font, so it needs real data.) */
  if (/data:(?:font\/[\w.+-]+|application\/(?:x-)?font[\w.+-]*|application\/vnd\.ms-fontobject)(?:;[\w=-]+)*;base64,[A-Za-z0-9+/]{64}/i.test(text)) problems.push(`${rel}: holds a font as inline data`);
}

if (problems.length) {
  console.error("The hosted build must not serve font files or take fonts from elsewhere:\n" + [...new Set(problems)].map((p) => "  " + p).join("\n"));
  process.exit(1);
}
console.log(`Hosted build: no font files served, no RKD font links, fonts only from Google, in ${files.length} files.`);
