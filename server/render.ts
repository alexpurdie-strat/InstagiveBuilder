/* Renders the Instagive page from the runtime on disk: its CSS and JS inlined, the config embedded as
   window.INSTAGIVE. Used for the builder's live preview (/preview/:slug) and for export (dist index.html).
   The page itself is put together in shared/render.ts, which the browser version uses too. */
import fs from "node:fs";
import path from "node:path";
import type { Config } from "../shared/schema.ts";
import { renderPageFrom, safeJson, type RenderOpts } from "../shared/render.ts";

export const ROOT = process.env.INSTAGIVE_ROOT || process.cwd();
export const RUNTIME_DIR = path.join(ROOT, "runtime");
export { safeJson };
export type { RenderOpts };

export function renderPage(config: Config, opts: RenderOpts): string {
  const css = fs.readFileSync(path.join(RUNTIME_DIR, "instagive.css"), "utf8");
  const js = fs.readFileSync(path.join(RUNTIME_DIR, "instagive.js"), "utf8");
  return renderPageFrom({ css, js }, config, opts);
}
