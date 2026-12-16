/* The Instagive page as one HTML document: the runtime's CSS and JS inlined, the config embedded as
   window.INSTAGIVE. The server reads the runtime from disk and the browser version carries it in its bundle; both
   hand the text to this one function, so the preview and the export are the same page everywhere. */
import type { Config } from "./schema.ts";
import { resolvedConfig } from "./color.ts";
import { fontsHref } from "./fonts.ts";
import { escapeHtml } from "./rich.ts";

export interface RenderOpts {
  assetBase: string;    // prefix for config asset paths ("/files/<slug>/" in preview, "" in export)
  runtimeBase: string;  // prefix for the runtime's own assets ("/runtime/assets/" in preview, "runtime/" in export)
  preview: boolean;     // listens for postMessage config updates from the builder
  fontsCss?: string;    // self-hosted @font-face CSS (export option); otherwise a Google Fonts link
}

/* JSON that is safe inside a <script> element */
export const safeJson = (v: unknown) =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function renderPageFrom(runtime: { css: string; js: string }, config: Config, opts: RenderOpts): string {
  const { css, js } = runtime;
  const cfg = resolvedConfig(config);
  /* builder-only source text stays out of the page */
  cfg.mailer = { ...cfg.mailer, pieces: cfg.mailer.pieces.map(({ text: _t, ...p }) => p) };
  cfg.storySets = cfg.storySets.map((set) => ({ ...set, stories: set.stories.map(({ transcript: _t, ...s }) => s) }));
  const title = `${config.org.shortName || config.org.name} Stories`;
  const href = fontsHref(config);
  const fonts = opts.fontsCss
    ? `<style>${opts.fontsCss}</style>`
    : href ? `<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="stylesheet" href="${escapeHtml(href)}">` : "";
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
