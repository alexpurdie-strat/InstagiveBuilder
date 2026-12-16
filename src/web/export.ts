/* Export in the browser: the same site the server writes (index.html with the runtime and config inlined, the
   files it points at, the runtime's own images, optional self-hosted fonts, config.json, README.md, .nojekyll)
   and the same zip, kept in browser storage under exports/<slug>/ and served from there by the service worker. */
import { zip, type AsyncZippable } from "fflate";
import type { ExportReq } from "../../shared/api.ts";
import { HttpError, collectAssetPaths, extOf, safeVersion } from "../../shared/files.ts";
import { fontsHref } from "../../shared/fonts.ts";
import type { JobCtx } from "../../shared/jobs.ts";
import { readme } from "../../shared/readme.ts";
import { renderPageFrom } from "../../shared/render.ts";
import { normalizeConfig, type Config, type ExportInfo, type Project } from "../../shared/schema.ts";
import { BASE, RUNTIME, projectDir, readProject, writeExportInfo } from "./projects.ts";
import { vfs } from "./vfs.ts";

declare const __RUNTIME_ASSETS__: string[];

export const S_COLLECT = "Collect assets";
const S_RENDER = "Render page";
const S_FONTS = "Fonts";
const S_README = "Write README";
const S_ZIP = "Zip";
export const EXPORT_STEPS = [S_COLLECT, S_RENDER, S_FONTS, S_README, S_ZIP];

/* already packed: storing them as they are is faster and no larger */
const PACKED = new Set([".mp4", ".m4v", ".mov", ".webm", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".woff", ".woff2", ".zip", ".pdf"]);

export async function runExport(slug: string, body: ExportReq | undefined, ctx: JobCtx): Promise<ExportInfo> {
  const cfg = body?.config;
  if (cfg !== undefined && (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))) throw new HttpError(400, "config must be an object.");
  const project = await readProject(slug);
  const config = cfg ? normalizeConfig(cfg) : project.config;
  const proj: Project = { ...project, config };
  const src = projectDir(slug), outRoot = `exports/${slug}`, site = `${outRoot}/site`;

  /* 1. assets */
  ctx.start(S_COLLECT);
  await vfs.remove(outRoot);
  const wanted = collectAssetPaths(config);
  const qrFile = config.qr.file;
  if (qrFile && /^qr\/.+\.svg$/.test(qrFile)) {
    const stem = qrFile.replace(/\.svg$/, "").replace(/-rounded$/, "");
    for (const sib of [`${stem}.svg`, `${stem}.png`, `${stem}-rounded.svg`])
      if (!wanted.includes(sib) && (await vfs.has(`${src}/${sib}`))) wanted.push(sib);
  }
  const missing: string[] = [];
  let copied = 0;
  for (const rel of wanted) {
    const blob = await vfs.blob(`${src}/${rel}`);
    if (!blob) { missing.push(rel); ctx.log(`Missing: ${rel}`); }
    else { await vfs.put(`${site}/${rel}`, blob); copied++; }
    ctx.progress((copied + missing.length) / Math.max(1, wanted.length));
  }
  let runtimeFiles = 0;
  for (const name of __RUNTIME_ASSETS__) {
    const r = await fetch(`${BASE}runtime/assets/${name}`);
    if (!r.ok) throw new Error(`The page’s own image ${name} didn’t load (${r.status}). Reload and export again.`);
    await vfs.put(`${site}/runtime/${name}`, await r.blob());
    runtimeFiles++;
  }
  ctx.done(S_COLLECT, `${copied} file${copied === 1 ? "" : "s"}${missing.length ? `, ${missing.length} missing` : ""}, ${runtimeFiles} runtime image${runtimeFiles === 1 ? "" : "s"}`);

  /* 2. page */
  ctx.start(S_RENDER);
  const render = (fontsCss?: string) => renderPageFrom(RUNTIME, config, { assetBase: "", runtimeBase: "runtime/", preview: false, fontsCss });
  await vfs.put(`${site}/index.html`, render(), "text/html; charset=utf-8");
  ctx.done(S_RENDER, "index.html");

  /* 3. fonts */
  let fontNote = "Google Fonts link";
  if (!config.build.selfHostFonts) {
    ctx.skip(S_FONTS, "Using the Google Fonts link (self-hosting is off)");
  } else {
    ctx.start(S_FONTS);
    try {
      const got = await selfHostFonts(config, `${site}/fonts`, ctx);
      await vfs.put(`${site}/index.html`, render(got.css), "text/html; charset=utf-8");
      fontNote = `self-hosted (${got.files} files in fonts/)`;
      ctx.done(S_FONTS, `${got.files} woff2 file${got.files === 1 ? "" : "s"}`);
    } catch (e) {
      const msg = (e as Error).message;
      ctx.log(`Fonts: ${msg}. Falling back to the Google Fonts link.`);
      await vfs.remove(`${site}/fonts`);
      ctx.skip(S_FONTS, `Couldn't download the fonts (${msg}); using the Google Fonts link`);
    }
  }

  /* 4. config, README, .nojekyll */
  ctx.start(S_README);
  await vfs.put(`${site}/config.json`, JSON.stringify(config, null, 2) + "\n");
  await vfs.put(`${site}/.nojekyll`, "", "text/plain; charset=utf-8");
  await vfs.put(`${site}/README.md`, readme(proj, { missing, fontNote }));
  ctx.done(S_README, "README.md, config.json, .nojekyll");

  /* 5. zip */
  ctx.start(S_ZIP);
  const version = safeVersion(config.build.assetVersion);
  const zipName = `${slug}-instagive-${version}.zip`;
  const files: AsyncZippable = {};
  let n = 0, bytes = 0;
  const paths = await vfs.list(site);
  for (const path of paths) {
    const blob = await vfs.blob(path);
    if (!blob) continue;
    files[path.slice(site.length + 1)] = [new Uint8Array(await blob.arrayBuffer()), { level: PACKED.has(extOf(path).toLowerCase()) ? 0 : 6 }];
    n++; bytes += blob.size;
    ctx.progress((n / Math.max(1, paths.length)) * 0.5);
  }
  const packed = await new Promise<Uint8Array>((resolve, reject) => zip(files, (err, data) => (err ? reject(err) : resolve(data))));
  await vfs.put(`${outRoot}/${zipName}`, new Blob([packed as BlobPart], { type: "application/zip" }));
  ctx.done(S_ZIP, `${zipName} (${(packed.length / 1048576).toFixed(1)} MB)`);

  const info: ExportInfo = { at: new Date().toISOString(), dir: site, zip: `${outRoot}/${zipName}`, url: `${BASE}exports/${slug}/`, version: config.build.assetVersion, files: n, bytes };
  await writeExportInfo(slug, info);
  return info;
}

/* Download the Google Fonts CSS and its font files; returns CSS that points at fonts/<file> */
async function selfHostFonts(config: Config, dir: string, ctx: JobCtx): Promise<{ css: string; files: number }> {
  const href = fontsHref(config);
  if (!href) return { css: "", files: 0 }; // every face is one of the campaign's own files
  ctx.log(`GET ${href}`);
  const res = await fetch(href, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Google Fonts answered ${res.status}`);
  let css = await res.text();
  const urls = [...new Set([...css.matchAll(/url\((['"]?)(https:\/\/fonts\.gstatic\.com\/[^)'"]+)\1\)/g)].map((m) => m[2]))];
  if (!urls.length) throw new Error("the stylesheet listed no font files");
  const names = new Set<string>();
  let i = 0;
  for (const u of urls) {
    const parts = new URL(u).pathname.split("/").filter(Boolean); // s/<family>/<v>/<file>
    const fam = (parts[1] || "font").replace(/[^a-z0-9-]/gi, "");
    let name = `${fam}-${parts[parts.length - 1]}`.replace(/[^A-Za-z0-9._-]/g, "");
    if (!/\.(woff2?|ttf|otf)$/i.test(name)) name += ".woff2";
    while (names.has(name)) name = name.replace(/(\.\w+)$/, `-${names.size}$1`);
    names.add(name);
    const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${u} answered ${r.status}`);
    await vfs.put(`${dir}/${name}`, await r.blob());
    css = css.split(u).join(`fonts/${name}`);
    ctx.progress(++i / urls.length);
  }
  await vfs.put(`${dir}/fonts.css`, css.replace(/url\(fonts\//g, "url("));
  return { css, files: urls.length };
}
