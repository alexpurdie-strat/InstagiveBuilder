/* Export (blueprint §14.4): exports/<slug>/site/ with index.html (runtime and config inlined), the referenced
   assets and QR files, the runtime's own images, optional self-hosted fonts, config.json, README.md and
   .nojekyll, zipped to exports/<slug>/<slug>-instagive-<assetVersion>.zip. */
import fs from "node:fs";
import path from "node:path";
import { renderPage, RUNTIME_DIR } from "./render.ts";
import { EXPORTS_DIR, HttpError, exists, projectDir, readProject, writeExportInfo } from "./projects.ts";
import { run, startJob } from "./pipeline.ts";
import type { JobCtx } from "./pipeline.ts";
import { normalizeConfig } from "../shared/schema.ts";
import type { Config, ExportInfo, Project } from "../shared/schema.ts";
import type { Job } from "../shared/api.ts";
import { fontsHref } from "../shared/fonts.ts";
import { countBy, plainMsg, stepName, titleText, validate, type Issue } from "../shared/validate.ts";
import { stripTags } from "../shared/rich.ts";

const S_COLLECT = "Collect assets";
const S_RENDER = "Render page";
const S_FONTS = "Fonts";
const S_README = "Write README";
const S_ZIP = "Zip";

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function startExportJob(slug: string, body: any): Job<ExportInfo> {
  projectDir(slug); // validates the slug
  const cfg = body?.config;
  if (cfg !== undefined && (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))) throw new HttpError(400, "config must be an object.");
  return startJob<ExportInfo>("export", [S_COLLECT, S_RENDER, S_FONTS, S_README, S_ZIP], (ctx) => runExport(slug, cfg, ctx));
}

/* Every string leaf that names a project file */
export function collectAssetPaths(config: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (/^(assets|qr)\//.test(v) && !v.split("/").includes("..") && !/[?#]/.test(v)) out.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(config);
  return [...out].sort();
}

async function walkFiles(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const r = await walkFiles(p);
      files += r.files;
      bytes += r.bytes;
    } else if (e.isFile()) {
      files++;
      bytes += (await fs.promises.stat(p)).size;
    }
  }
  return { files, bytes };
}

const safeVersion = (v: string) => String(v || "build").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "") || "build";

async function runExport(slug: string, bodyConfig: Partial<Config> | undefined, ctx: JobCtx): Promise<ExportInfo> {
  const project = await readProject(slug);
  const config = bodyConfig ? normalizeConfig(bodyConfig) : project.config;
  const proj: Project = { ...project, config };
  const src = projectDir(slug);
  const outRoot = path.join(EXPORTS_DIR, slug);
  const site = path.join(outRoot, "site");

  /* 1. assets */
  ctx.start(S_COLLECT);
  await fs.promises.rm(site, { recursive: true, force: true });
  await fs.promises.mkdir(site, { recursive: true });
  const wanted = collectAssetPaths(config);
  const qrFile = config.qr.file;
  if (qrFile && /^qr\/.+\.svg$/.test(qrFile)) {
    const stem = qrFile.replace(/\.svg$/, "").replace(/-rounded$/, "");
    for (const sib of [`${stem}.svg`, `${stem}.png`, `${stem}-rounded.svg`])
      if (!wanted.includes(sib) && (await exists(path.join(src, sib)))) wanted.push(sib);
  }
  const missing: string[] = [];
  let copied = 0;
  for (const rel of wanted) {
    const from = path.join(src, rel);
    const to = path.join(site, rel);
    if (!from.startsWith(src + path.sep) || !(await exists(from))) {
      missing.push(rel);
      ctx.log(`Missing: ${rel}`);
    } else {
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(from, to);
      copied++;
    }
    ctx.progress((copied + missing.length) / Math.max(1, wanted.length));
  }
  const runtimeAssets = path.join(RUNTIME_DIR, "assets");
  let runtimeFiles = 0;
  if (await exists(runtimeAssets)) {
    await fs.promises.cp(runtimeAssets, path.join(site, "runtime"), { recursive: true });
    runtimeFiles = (await walkFiles(path.join(site, "runtime"))).files;
  }
  ctx.done(S_COLLECT, `${copied} file${copied === 1 ? "" : "s"}${missing.length ? `, ${missing.length} missing` : ""}, ${runtimeFiles} runtime image${runtimeFiles === 1 ? "" : "s"}`);

  /* 2. page */
  ctx.start(S_RENDER);
  for (const f of ["instagive.css", "instagive.js"])
    if (!(await exists(path.join(RUNTIME_DIR, f)))) throw new Error(`The runtime isn't built yet: runtime/${f} is missing.`);
  const render = (fontsCss?: string) =>
    renderPage(config, { assetBase: "", runtimeBase: "runtime/", preview: false, fontsCss });
  await fs.promises.writeFile(path.join(site, "index.html"), render());
  ctx.done(S_RENDER, "index.html");

  /* 3. fonts */
  let fontNote = "Google Fonts link";
  if (!config.build.selfHostFonts) {
    ctx.skip(S_FONTS, "Using the Google Fonts link (self-hosting is off)");
  } else {
    ctx.start(S_FONTS);
    try {
      const fontsCss = await selfHostFonts(config, path.join(site, "fonts"), ctx);
      await fs.promises.writeFile(path.join(site, "index.html"), render(fontsCss.css));
      fontNote = `self-hosted (${fontsCss.files} files in fonts/)`;
      ctx.done(S_FONTS, `${fontsCss.files} woff2 file${fontsCss.files === 1 ? "" : "s"}`);
    } catch (e) {
      const msg = (e as Error).message;
      ctx.log(`Fonts: ${msg}. Falling back to the Google Fonts link.`);
      await fs.promises.rm(path.join(site, "fonts"), { recursive: true, force: true });
      ctx.skip(S_FONTS, `Couldn't download the fonts (${msg}); using the Google Fonts link`);
    }
  }

  /* 4. config, README, .nojekyll */
  ctx.start(S_README);
  await fs.promises.writeFile(path.join(site, "config.json"), JSON.stringify(config, null, 2) + "\n");
  await fs.promises.writeFile(path.join(site, ".nojekyll"), "");
  await fs.promises.writeFile(path.join(site, "README.md"), readme(proj, { missing, fontNote }));
  ctx.done(S_README, "README.md, config.json, .nojekyll");

  /* 5. zip */
  ctx.start(S_ZIP);
  const version = safeVersion(config.build.assetVersion);
  const zipName = `${slug}-instagive-${version}.zip`;
  const zip = path.join(outRoot, zipName);
  await fs.promises.rm(zip, { force: true });
  await run("zip", ["-r", "-q", path.join("..", zipName), "."], { cwd: site, log: (l) => ctx.log(l) });
  const { files, bytes } = await walkFiles(site);
  const zipBytes = (await fs.promises.stat(zip)).size;
  ctx.done(S_ZIP, `${zipName} (${(zipBytes / 1048576).toFixed(1)} MB)`);

  const info: ExportInfo = {
    at: new Date().toISOString(),
    dir: site,
    zip,
    url: `/exports/${slug}/`,
    version: config.build.assetVersion,
    files,
    bytes,
  };
  await writeExportInfo(slug, info);
  return info;
}

/* Download the Google Fonts CSS and its woff2 files; returns CSS that points at fonts/<file>. */
async function selfHostFonts(config: Config, dir: string, ctx: JobCtx): Promise<{ css: string; files: number }> {
  const href = fontsHref(config);
  ctx.log(`GET ${href}`);
  const res = await fetch(href, { headers: { "User-Agent": CHROME_UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Google Fonts answered ${res.status}`);
  let css = await res.text();
  const urls = [...new Set([...css.matchAll(/url\((['"]?)(https:\/\/fonts\.gstatic\.com\/[^)'"]+)\1\)/g)].map((m) => m[2]))];
  if (!urls.length) throw new Error("the stylesheet listed no font files");
  await fs.promises.mkdir(dir, { recursive: true });
  const names = new Set<string>();
  let i = 0;
  for (const u of urls) {
    const parts = new URL(u).pathname.split("/").filter(Boolean); // s/<family>/<v>/<file>
    const fam = (parts[1] || "font").replace(/[^a-z0-9-]/gi, "");
    let name = `${fam}-${parts[parts.length - 1]}`.replace(/[^A-Za-z0-9._-]/g, "");
    if (!/\.(woff2?|ttf|otf)$/i.test(name)) name += ".woff2";
    while (names.has(name)) name = name.replace(/(\.\w+)$/, `-${names.size}$1`);
    names.add(name);
    const r = await fetch(u, { headers: { "User-Agent": CHROME_UA }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${u} answered ${r.status}`);
    await fs.promises.writeFile(path.join(dir, name), Buffer.from(await r.arrayBuffer()));
    css = css.split(u).join(`fonts/${name}`);
    ctx.progress(++i / urls.length);
  }
  await fs.promises.writeFile(path.join(dir, "fonts.css"), css.replace(/url\(fonts\//g, "url("));
  return { css, files: urls.length };
}

function readme(project: Project, extra: { missing: string[]; fontNote: string }): string {
  const c = project.config;
  const L: string[] = [];
  const title = [c.org.name, c.campaign.name].filter((s) => s && s.trim()).join(": ");
  L.push(`# ${title || project.name}`, "");
  L.push(`Instagive build \`${c.build.assetVersion}\`, exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from the “${project.name}” project.`, "");

  L.push("## Published URL", "", c.build.baseUrl || "(not set)", "");

  L.push("## QR code", "");
  if (c.qr.file) {
    const stem = c.qr.file.replace(/\.svg$/, "").replace(/-rounded$/, "");
    L.push(`- \`${stem}.svg\`: vector, square modules, for print`);
    L.push(`- \`${stem}.png\`: 1200 px PNG`);
    L.push(`- \`${stem}-rounded.svg\`: rounded modules, for the web`);
    L.push("");
    const size = c.qr.version ? 17 + 4 * c.qr.version : null;
    L.push(`Encodes ${c.qr.url || "(unknown URL)"}${c.qr.version ? `, version ${c.qr.version} (${size}×${size} modules)` : ""}, error correction ${c.qr.level}, ink ${c.qr.ink}.`);
    if (c.qr.url && c.qr.url !== c.build.baseUrl) L.push("", `**Warning:** the QR code encodes ${c.qr.url}, but the published URL is ${c.build.baseUrl}. Regenerate it.`);
  } else {
    L.push("No QR code was generated.");
  }
  L.push("");

  L.push("## Stories", "");
  c.storySets.forEach((set, si) => {
    const ships = si === 0 || c.build.reviewToggle;
    L.push(`### ${set.title || `Set ${si + 1}`}${ships ? "" : " (not shipped: the review toggle is off)"}`, "");
    set.stories.forEach((s, i) => {
      const t = titleText(s) || stripTags(s.ring) || `Story ${i + 1}`;
      const media = s.video ? `\`${s.video}\` (${(s.dur / 1000).toFixed(1)} s)` : "placeholder";
      L.push(`${i + 1}. ${t}: ${media}`);
    });
    if (!set.stories.length) L.push("(no stories)");
    L.push("");
  });

  const issues = validate(project);
  const n = countBy(issues);
  L.push("## Validation", "");
  L.push(`${n.error} error${n.error === 1 ? "" : "s"}, ${n.warn} warning${n.warn === 1 ? "" : "s"}, ${n.info} note${n.info === 1 ? "" : "s"}.`, "");
  /* Each line names its step: several messages only make sense with it ("Replace the placeholder copy in the body") */
  const line = (kind: string, i: Issue) => `- ${kind}, ${i.step === "publish" ? "fit check" : stepName(i.step)}: ${plainMsg(i)}`;
  for (const i of issues.filter((x) => x.level === "error")) L.push(line("Error", i));
  for (const i of issues.filter((x) => x.level === "warn")) L.push(line("Warning", i));
  for (const i of issues.filter((x) => x.level === "info")) L.push(line("Note", i));
  if (extra.missing.length) for (const m of extra.missing) L.push(`- Missing file: \`${m}\` is referenced by the config but isn't in the project.`);
  if (issues.length || extra.missing.length) L.push("");

  L.push("## QA matrix", "");
  if (!project.qa || !project.qa.results.length) {
    L.push("Not run.");
  } else {
    L.push(`Run ${project.qa.at}.`, "", "| Viewport | Layout | Issues |", "|---|---|---|");
    for (const r of project.qa.results) {
      const iss = r.issues.length ? r.issues.map((x) => `${x.level === "error" ? "Error" : "Warning"}: ${x.msg}`).join("<br>") : "None";
      L.push(`| ${r.w}×${r.h} | ${r.layout} | ${iss.replace(/\|/g, "\\|")} |`);
    }
  }
  L.push("");

  L.push("## Fonts", "", extra.fontNote === "Google Fonts link" ? "Loaded from Google Fonts." : `Fonts are ${extra.fontNote}.`, "");

  L.push("## Host it", "");
  L.push("Upload the contents of this folder to any static host that answers HTTP range requests: GitHub Pages,");
  L.push("S3 (with or without CloudFront), Netlify, Cloudflare Pages or another CDN. Range requests let phones seek");
  L.push("and stream the story videos. Don't test with `python -m http.server`: it ignores range requests, so video");
  L.push("seeking fails. `.nojekyll` keeps GitHub Pages from skipping files.");
  L.push("");
  L.push(`Bump \`build.assetVersion\` (now \`${c.build.assetVersion}\`) whenever art or video changes, so browsers fetch the new files.`);
  L.push("");
  return L.join("\n");
}
