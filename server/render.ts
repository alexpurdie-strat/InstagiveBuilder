/* Renders the Instagive page: the runtime's CSS and JS inlined, the config embedded as window.INSTAGIVE.
   Used for the builder's live preview (/preview/:slug) and for export (dist index.html). */
import fs from "node:fs";
import path from "node:path";
import type { Config } from "../shared/schema.ts";
import { resolvedConfig } from "../shared/color.ts";
import { fontsHref } from "../shared/fonts.ts";
import { escapeHtml } from "../shared/rich.ts";

export const ROOT = process.env.INSTAGIVE_ROOT || process.cwd();
export const RUNTIME_DIR = path.join(ROOT, "runtime");

export interface RenderOpts {
  assetBase: string;    // prefix for config asset paths ("/files/<slug>/" in preview, "" in export)
  runtimeBase: string;  // prefix for the runtime's own assets ("/runtime/assets/" in preview, "runtime/" in export)
  preview: boolean;     // listens for postMessage config updates from the builder
  fontsCss?: string;    // self-hosted @font-face CSS (export option); otherwise a Google Fonts link
}

/* JSON that is safe inside a <script> element */
export const safeJson = (v: unknown) =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function renderPage(config: Config, opts: RenderOpts): string {
  const css = fs.readFileSync(path.join(RUNTIME_DIR, "instagive.css"), "utf8");
  const js = fs.readFileSync(path.join(RUNTIME_DIR, "instagive.js"), "utf8");
  const cfg = resolvedConfig(config);
  /* builder-only source text stays out of the page */
  cfg.mailer = { ...cfg.mailer, pieces: cfg.mailer.pieces.map(({ text: _t, ...p }) => p) };
  cfg.storySets = cfg.storySets.map((set) => ({ ...set, stories: set.stories.map(({ transcript: _t, ...s }) => s) }));
  const title = `${config.org.shortName || config.org.name} Stories`;
  const fonts = opts.fontsCss
    ? `<style>${opts.fontsCss}</style>`
    : `<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="stylesheet" href="${escapeHtml(fontsHref(config))}">`;
  const boot = { config: cfg, assetBase: opts.assetBase, runtimeBase: opts.runtimeBase, preview: opts.preview };
  return `<!doctype html>
<html lang="${escapeHtml(config.lang || "en")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${escapeHtml(cfg.brand.colors.desk)}">
<title>${escapeHtml(title)}</title>
${fonts}
<style>
${css}
</style>
</head>
<body>
<div id="instagive"></div>
<script>window.INSTAGIVE=${safeJson(boot)};</script>
<script>
${js}
</script>
</body>
</html>
`;
}
