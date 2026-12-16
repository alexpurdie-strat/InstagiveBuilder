import type { ClientSummary, CopyFilesReq, TranscribeReq, ScanSiteReq, SiteLogo, SiteScan, UseClientResult,
  BurnQrReq, CreateProjectReq, EnvInfo, ExportReq, Job, PdfBrand, PdfBrandReq, PdfReq, PosterReq, ProjectSummary, QrReq, QrResult, VideoReq,
} from "../shared/api.ts";
import type { AssetInfo, Project } from "../shared/schema.ts";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try { const b = await res.json(); if (b?.error) msg = b.error; } catch { /* not json */ }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}
/* On GitHub Pages there is no server behind the builder: the same calls are answered in the browser (src/web/). */
export const WEB = import.meta.env.MODE === "pages";
const BASE = import.meta.env.BASE_URL;

const post = <T>(url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => json<T>(r));
const P = (slug: string) => `/api/projects/${encodeURIComponent(slug)}`;

const http = {
  env: () => fetch("/api/env").then((r) => json<EnvInfo>(r)),
  list: () => fetch("/api/projects").then((r) => json<{ projects: ProjectSummary[] }>(r)),
  create: (req: CreateProjectReq) => post<Project>("/api/projects", req),
  get: (slug: string) => fetch(P(slug)).then((r) => json<Project>(r)),
  save: (p: Project) =>
    fetch(P(p.slug), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(p) }).then((r) => json<{ updatedAt: string }>(r)),
  remove: (slug: string) => fetch(P(slug), { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),
  video: (slug: string, req: VideoReq) => post<{ job: Job }>(P(slug) + "/video", req),
  poster: (slug: string, req: PosterReq) => post<{ asset: AssetInfo }>(P(slug) + "/poster", req),
  pdf: (slug: string, req: PdfReq) => post<{ job: Job }>(P(slug) + "/pdf", req),
  pdfBrand: (slug: string, req: PdfBrandReq) => post<PdfBrand>(P(slug) + "/pdf-brand", req),
  qr: (slug: string, req: QrReq) => post<QrResult>(P(slug) + "/qr", req),
  burnQr: (slug: string, req: BurnQrReq) => post<{ asset: AssetInfo }>(P(slug) + "/burn-qr", req),
  transcribe: (slug: string, req: TranscribeReq) => post<{ job: Job }>(P(slug) + "/transcribe", req),
  copyFiles: (slug: string, req: CopyFilesReq) => post<{ assets: AssetInfo[] }>(P(slug) + "/copy-files", req),
  clients: () => fetch("/api/clients").then((r) => json<{ clients: ClientSummary[] }>(r)),
  saveClient: (from: string) => post<ClientSummary>("/api/clients", { from }),
  removeClient: (slug: string) => fetch("/api/clients/" + encodeURIComponent(slug), { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),
  useClient: (slug: string, client: string) => post<UseClientResult>(P(slug) + "/use-client", { client }),
  logoInfo: (slug: string, paths: string[]) => post<{ logos: SiteLogo[] }>(P(slug) + "/logo-info", { paths }),
  clearWhite: (slug: string, path: string) => post<{ asset: AssetInfo; changed: boolean }>(P(slug) + "/clear-white", { path }),
  scanSite: (slug: string, req: ScanSiteReq) => post<SiteScan>(P(slug) + "/scan-site", req),
  exportSite: (slug: string, req: ExportReq) => post<{ job: Job }>(P(slug) + "/export", req),
  job: (id: string) => fetch(`/api/jobs/${encodeURIComponent(id)}`).then((r) => json<Job>(r)),
  reveal: (path: string) => post<{ ok: true }>("/api/reveal", { path }),

  /* Raw-body upload with progress */
  upload(slug: string, file: File, dir?: string, onProgress?: (f: number) => void): Promise<{ asset: AssetInfo }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const q = new URLSearchParams({ name: file.name });
      if (dir) q.set("dir", dir);
      xhr.open("POST", `${P(slug)}/upload?${q}`);
      xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
      xhr.onload = () => {
        try {
          const body = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 400) reject(new Error(body.error || xhr.statusText)); else resolve(body);
        } catch (e) { reject(e); }
      };
      xhr.onerror = () => reject(new Error("Upload failed"));
      xhr.send(file);
    });
  },
};

function inBrowser(): typeof http {
  let loaded: Promise<typeof http> | null = null;
  const backend = () => (loaded ??= import("./web/backend.ts").then((m) => m.backend, (e) => { loaded = null; throw e; }));
  /* When a part of the builder doesn't load, the browser's own words name a file, which helps nobody. main.tsx
     reloads once for this; these words are for when that didn't cure it. */
  const part = /dynamically imported module|importing a module script failed|failed to load module script/i;
  return new Proxy({} as typeof http, {
    get: (_t, call: string) => async (...args: unknown[]) => {
      try { return await ((await backend()) as Record<string, (...a: unknown[]) => unknown>)[call](...args); }
      catch (e) {
        if (e instanceof Error && part.test(e.message)) throw new Error("Part of the builder didn’t load. Reload the page and try again.");
        throw e;
      }
    },
  });
}
export const api: typeof http = WEB ? inBrowser() : http;

export async function waitJob<R>(id: string, onUpdate?: (j: Job<R>) => void): Promise<Job<R>> {
  for (;;) {
    const j = await api.job(id);
    onUpdate?.(j as Job<R>);
    if (j.status === "done") return j as Job<R>;
    if (j.status === "error") throw Object.assign(new Error(j.error || "Job failed"), { job: j });
    await new Promise((r) => setTimeout(r, 450));
  }
}

/* Where a campaign's files, its preview and its export are served: by the local server, or on GitHub Pages by the
   service worker, out of browser storage. BASE is "/" locally and the site's folder on Pages. */
export const clientFileUrl = (slug: string, path: string) => `${BASE}client-files/${encodeURIComponent(slug)}/${path}`;
export const fileUrl = (slug: string, path: string | null | undefined) =>
  path ? (/^(https?:|data:|blob:|\/)/.test(path) ? path : `${BASE}files/${encodeURIComponent(slug)}/${path}`) : "";
export const previewUrl = (slug: string) => `${BASE}preview/${encodeURIComponent(slug)}`;
export const exportFileUrl = (slug: string, file: string) => `${BASE}exports/${encodeURIComponent(slug)}/${file}`;
