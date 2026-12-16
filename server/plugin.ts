/* Vite plugin: mounts the Instagive API and static routes on the dev (and preview) server, ahead of Vite's own
   middleware. Route table and types: shared/api.ts. */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin, Connect } from "vite";
import type { EnvInfo } from "../shared/api.ts";
import { ROOT, RUNTIME_DIR, renderPage } from "./render.ts";
import { sendFile, safeJoin, isInside, notFound } from "./static.ts";
import {
  EXPORTS_DIR, HttpError, PROJECTS_DIR, createFromRequest, deleteProject, isSlug, listProjects, projectDir, readProject,
  updateProject, copyFilesFrom } from "./projects.ts";
import { burnQr, clearWhite, getJob, handleUpload, hasBinary, makePoster, makeQr, startPdfJob, startVideoJob } from "./pipeline.ts";
import { logoInfo, scanSite } from "./autofill.ts";
import { pdfBrand } from "./pdfbrand.ts";
import { clientDir, deleteClient, listClients, saveClient, useClient } from "./clients.ts";
import { hasWhisper, startTranscribeJob, whisperModel } from "./transcribe.ts";
import { startExportJob } from "./export.ts";
import { escapeHtml } from "../shared/rich.ts";

const MAX_JSON = 20 * 1024 * 1024;

/* ---------- helpers ---------- */

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", Buffer.byteLength(data));
  res.end(data);
}

function sendHtml(res: ServerResponse, status: number, html: string) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(html);
}

function readJsonBody(req: IncomingMessage, limit = MAX_JSON): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        reject(new HttpError(400, `The request body is over ${Math.round(limit / 1048576)} MB.`));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(new HttpError(400, "The request body isn't valid JSON.")); }
    });
    req.on("error", (e) => { if (!done) { done = true; reject(e); } });
  });
}

function errorStatus(e: any): number {
  if (e instanceof HttpError) return e.status;
  if (e?.code === "ENOENT") return 404;
  return 500;
}

/* ---------- /api/env ---------- */

let envCache: Promise<Omit<EnvInfo, "root" | "whisper" | "whisperModel">> | null = null;
function envInfo(): Promise<EnvInfo> {
  envCache ??= (async () => {
    const [ffmpeg, ffprobe, pdfinfo, pdftoppm, zip] = await Promise.all([
      hasBinary("ffmpeg", ["-version"]), hasBinary("ffprobe", ["-version"]),
      hasBinary("pdfinfo", ["-v"]), hasBinary("pdftoppm", ["-v"]), hasBinary("zip", ["-v"]),
    ]);
    return { ffmpeg, ffprobe, poppler: pdfinfo && pdftoppm, zip };
  })();
  /* the speech model can be downloaded while the builder runs, so it's checked on every call */
  return Promise.all([envCache, hasWhisper()]).then(([e, cli]) => {
    const model = whisperModel("en");
    return { ...e, root: ROOT, whisper: cli && !!model, whisperModel: model ? path.basename(model, ".bin").replace(/^ggml-/, "") : null };
  });
}

/* ---------- /api ---------- */

async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const method = req.method || "GET";
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map((p) => {
    try { return decodeURIComponent(p); } catch { throw new HttpError(400, "Malformed URL."); }
  });
  const route = `${method} ${parts.map((p, i) => (i === 1 && (parts[0] === "projects" || parts[0] === "jobs" || parts[0] === "clients") ? ":id" : p)).join("/")}`;
  const slug = parts[0] === "projects" ? parts[1] : undefined;
  if (slug !== undefined && !isSlug(slug)) throw new HttpError(404, `No project “${slug}”.`);

  switch (route) {
    case "GET env":
      return sendJson(res, 200, await envInfo());

    case "GET projects":
      return sendJson(res, 200, { projects: await listProjects() });
    case "POST projects":
      return sendJson(res, 200, await createFromRequest(await readJsonBody(req)));

    case "GET projects/:id":
      return sendJson(res, 200, await readProject(slug!));
    case "PUT projects/:id":
      return sendJson(res, 200, await updateProject(slug!, await readJsonBody(req)));
    case "DELETE projects/:id":
      await deleteProject(slug!);
      return sendJson(res, 200, { ok: true });

    case "POST projects/:id/upload":
      return sendJson(res, 200, await handleUpload(slug!, req, url.searchParams));
    case "POST projects/:id/video":
      await readProject(slug!);
      return sendJson(res, 200, { job: startVideoJob(slug!, await readJsonBody(req)) });
    case "POST projects/:id/poster":
      return sendJson(res, 200, await makePoster(slug!, await readJsonBody(req)));
    case "POST projects/:id/pdf":
      await readProject(slug!);
      return sendJson(res, 200, { job: startPdfJob(slug!, await readJsonBody(req)) });
    case "GET clients":
      return sendJson(res, 200, { clients: await listClients() });
    case "POST clients":
      return sendJson(res, 200, await saveClient(await readJsonBody(req)));
    case "DELETE clients/:id":
      await deleteClient(parts[1]);
      return sendJson(res, 200, { ok: true });
    case "POST projects/:id/use-client":
      await readProject(slug!);
      return sendJson(res, 200, await useClient(slug!, await readJsonBody(req)));
    case "POST projects/:id/logo-info":
      await readProject(slug!);
      return sendJson(res, 200, await logoInfo(slug!, await readJsonBody(req)));
    case "POST projects/:id/clear-white":
      await readProject(slug!);
      return sendJson(res, 200, await clearWhite(slug!, await readJsonBody(req)));
    case "POST projects/:id/pdf-brand":
      await readProject(slug!);
      return sendJson(res, 200, await pdfBrand(slug!, await readJsonBody(req)));
    case "POST projects/:id/qr":
      return sendJson(res, 200, await makeQr(slug!, await readJsonBody(req)));
    case "POST projects/:id/burn-qr":
      return sendJson(res, 200, await burnQr(slug!, await readJsonBody(req)));
    case "POST projects/:id/transcribe":
      await readProject(slug!);
      return sendJson(res, 200, { job: await startTranscribeJob(slug!, await readJsonBody(req)) });
    case "POST projects/:id/copy-files":
      await readProject(slug!);
      return sendJson(res, 200, await copyFilesFrom(slug!, await readJsonBody(req)));
    case "POST projects/:id/scan-site":
      await readProject(slug!);
      return sendJson(res, 200, await scanSite(slug!, await readJsonBody(req)));
    case "POST projects/:id/export":
      await readProject(slug!);
      return sendJson(res, 200, { job: startExportJob(slug!, await readJsonBody(req)) });

    case "GET jobs/:id": {
      const job = getJob(parts[1]);
      if (!job) throw new HttpError(404, `No job “${parts[1]}” (jobs live in memory and reset when the server restarts).`);
      return sendJson(res, 200, job);
    }

    case "POST reveal": {
      const body = await readJsonBody(req);
      if (typeof body?.path !== "string" || !body.path.trim()) throw new HttpError(400, "path is required.");
      const abs = path.resolve(ROOT, body.path);
      if (!isInside(PROJECTS_DIR, abs) && !isInside(EXPORTS_DIR, abs)) throw new HttpError(400, "Only files inside projects/ or exports/ can be revealed.");
      if (!fs.existsSync(abs)) throw new HttpError(404, `Nothing at ${abs}.`);
      const child = spawn("open", ["-R", abs], { stdio: "ignore", detached: true });
      child.on("error", () => {});
      child.unref();
      return sendJson(res, 200, { ok: true });
    }
  }
  throw new HttpError(404, `No route ${method} ${url.pathname}.`);
}

/* ---------- /preview/:slug ---------- */

async function preview(res: ServerResponse, slug: string) {
  if (!isSlug(slug)) return sendHtml(res, 404, page("No such project", `There's no project “${escapeHtml(slug)}”.`));
  let project;
  try {
    project = await readProject(slug);
  } catch (e) {
    if (errorStatus(e) === 404) return sendHtml(res, 404, page("No such project", `There's no project “${escapeHtml(slug)}”.`));
    throw e;
  }
  const missing = ["instagive.css", "instagive.js"].filter((f) => !fs.existsSync(path.join(RUNTIME_DIR, f)));
  if (missing.length)
    return sendHtml(res, 503, page("Runtime not built yet", `The preview needs ${missing.map((f) => `<code>runtime/${f}</code>`).join(" and ")}.`));
  const html = renderPage(project.config, { assetBase: `/files/${slug}/`, runtimeBase: "/runtime/assets/", preview: true });
  sendHtml(res, 200, html);
}

const page = (title: string, msg: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
  `<style>body{font:15px/1.5 system-ui,sans-serif;color:#333;display:grid;place-items:center;min-height:90vh;margin:0}` +
  `div{max-width:420px;text-align:center}code{background:#f2f2f2;padding:1px 4px;border-radius:3px}</style></head>` +
  `<body><div><h1 style="font-size:18px">${escapeHtml(title)}</h1><p>${msg}</p></div></body></html>`;

/* ---------- the middleware ---------- */

export function instagiveMiddleware(): Connect.NextHandleFunction {
  return (req, res, next) => {
    const raw = req.url || "/";
    const p = raw.split("?")[0];
    const handled =
      p.startsWith("/api/") || p === "/api" ||
      p.startsWith("/files/") || p.startsWith("/client-files/") || p.startsWith("/exports/") || p === "/exports" ||
      p.startsWith("/runtime/") || p === "/preview" || p.startsWith("/preview/");
    if (!handled) return next();

    const work = async () => {
      const url = new URL(raw, "http://localhost");
      const pathname = url.pathname;

      if (pathname === "/api" || pathname.startsWith("/api/")) return api(req, res, url);

      if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(404, `No route ${req.method} ${pathname}.`);

      if (pathname.startsWith("/files/")) {
        const [, , slug, ...rest] = pathname.split("/");
        if (!isSlug(slug) || !rest.length) return notFound(res);
        const abs = safeJoin(projectDir(slug), rest.join("/"));
        if (!abs) return notFound(res);
        return sendFile(req, res, abs);
      }

      if (pathname.startsWith("/client-files/")) { // a saved client's logo, for the first page
        const [, , slug, ...rest] = pathname.split("/");
        if (!isSlug(slug) || !rest.length) return notFound(res);
        const abs = safeJoin(clientDir(slug), rest.join("/"));
        if (!abs) return notFound(res);
        return sendFile(req, res, abs);
      }

      if (pathname === "/exports" || pathname.startsWith("/exports/")) {
        const [, , slug, ...rest] = pathname.split("/");
        if (!isSlug(slug)) return notFound(res);
        if (!rest.length) { // /exports/<slug> -> /exports/<slug>/ so relative URLs resolve
          res.statusCode = 301;
          res.setHeader("Location", `/exports/${slug}/${url.search}`);
          return res.end();
        }
        const relPath = rest.join("/");
        const site = path.join(EXPORTS_DIR, slug, "site");
        const abs = safeJoin(site, relPath);
        if (!abs) return notFound(res);
        // the zip sits next to site/: /exports/<slug>/<slug>-instagive-<version>.zip
        if (rest.length === 1 && rest[0].endsWith(".zip") && !fs.existsSync(abs)) {
          const zip = safeJoin(path.join(EXPORTS_DIR, slug), rest[0]);
          if (zip) return sendFile(req, res, zip);
        }
        return sendFile(req, res, abs, { index: true });
      }

      if (pathname.startsWith("/runtime/")) {
        const abs = safeJoin(RUNTIME_DIR, pathname.slice("/runtime/".length));
        if (!abs) return notFound(res);
        return sendFile(req, res, abs);
      }

      if (pathname === "/preview" || pathname.startsWith("/preview/")) {
        const slug = pathname.split("/")[2] || "";
        return preview(res, slug);
      }
    };

    work().catch((e) => {
      const status = errorStatus(e);
      if (status >= 500) console.error("[instagive]", e);
      if (res.headersSent) { res.destroy(); return; }
      const msg = (e as Error)?.message || String(e);
      if (raw.startsWith("/api")) sendJson(res, status, { error: msg });
      else { res.statusCode = status; res.setHeader("Content-Type", "text/plain; charset=utf-8"); res.end(msg); }
    });
  };
}

export function instagiveServer(): Plugin {
  const mw = instagiveMiddleware();
  return {
    name: "instagive-server",
    configureServer(server) {
      server.middlewares.use(mw);
    },
    configurePreviewServer(server) {
      server.middlewares.use(mw);
    },
  };
}
