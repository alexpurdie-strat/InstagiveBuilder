import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The builder UI is a Vite + React app, run two ways.
//
// On a computer (npm run dev): the dev server also mounts the Instagive API: projects, uploads, the ffmpeg and
// poppler asset pipeline, QR, preview rendering and export (server/plugin.ts).
//
// On GitHub Pages (npm run build:pages): a static site with no server. The same API is answered in the browser
// (src/web/), and a service worker serves each campaign's files out of browser storage (public/sw.js).
const PAGES_BASE = process.env.PAGES_BASE || "/InstagiveBuilder/";

/* What the static site needs beside the bundle: the page runtime's own images and pdf.js's font and decoder data */
function pagesFiles(): Plugin {
  let out = "dist";
  return {
    name: "instagive-pages-files",
    apply: "build",
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    async closeBundle() {
      const copy = (from: string, to: string) => fs.promises.cp(from, path.join(out, to), { recursive: true });
      await copy("runtime/assets", "runtime/assets");
      for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) await copy(`node_modules/pdfjs-dist/${dir}`, `pdfjs/${dir}`);
      await fs.promises.writeFile(path.join(out, ".nojekyll"), "");
    },
  };
}

export default defineConfig(async ({ mode }) => {
  const pages = mode === "pages";
  return {
    base: pages ? PAGES_BASE : "/",
    plugins: [react(), pages ? pagesFiles() : (await import("./server/plugin.ts")).instagiveServer()],
    define: { __RUNTIME_ASSETS__: JSON.stringify(fs.readdirSync("runtime/assets").filter((f) => !f.startsWith("."))) },
    cacheDir: pages ? "node_modules/.vite-pages" : "node_modules/.vite",
    build: { outDir: "dist", target: "es2022", chunkSizeWarningLimit: 3000 },
    server: { port: 5280, strictPort: false },
    preview: { port: 5281, strictPort: true },
  };
});
