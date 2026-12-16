/* Builds the sample mail package in examples/sample-mailer: the QR code, the print PDF (one page per piece, each at
   its own trim size) and a PNG preview of every piece. Needs Google Chrome (or Chromium) and poppler.

   npm run build:sample-mailer */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import QRCode from "qrcode";

const DIR = path.resolve(import.meta.dirname, "../examples/sample-mailer");
const PDF = path.join(DIR, "hollowbrook-year-end-2026.pdf");
const STORIES = "https://hollowbrook.example.org/stories?c=26YE042";

const chrome = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));
if (!chrome) {
  console.error("Google Chrome wasn't found. Set CHROME to its path.");
  process.exit(1);
}

const svg = await QRCode.toString(STORIES, { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#1F2624", light: "#FFFFFF" } });
fs.writeFileSync(path.join(DIR, "assets/qr-stories.svg"), svg);
console.log(`QR code: ${STORIES}`);

execFileSync(chrome, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-pdf-header-footer", "--hide-scrollbars",
  `--print-to-pdf=${PDF}`, pathToFileURL(path.join(DIR, "package.html")).href,
], { stdio: "ignore" });

const info = execFileSync("pdfinfo", ["-f", "1", "-l", "99", PDF], { encoding: "utf8" });
const sizes = [...info.matchAll(/^Page\s+(\d+) size:\s+([\d.]+) x ([\d.]+)/gm)].map((m) => `${(+m[2] / 72).toFixed(3)} x ${(+m[3] / 72).toFixed(3)} in`);
console.log(`PDF: ${path.relative(process.cwd(), PDF)}`);
sizes.forEach((s, i) => console.log(`  page ${i + 1}: ${s}`));

const prev = path.join(DIR, "previews");
fs.rmSync(prev, { recursive: true, force: true });
fs.mkdirSync(prev);
execFileSync("pdftoppm", ["-r", "72", "-png", PDF, path.join(prev, "piece")]);
console.log(`Previews: ${fs.readdirSync(prev).length} PNGs in ${path.relative(process.cwd(), prev)}`);
