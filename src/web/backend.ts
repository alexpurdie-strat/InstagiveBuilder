/* The builder's API, answered in the browser: the same calls src/api.ts makes to the local server, done here with
   browser storage, pdf.js, WebCodecs and a canvas. The heavy parts load when first used. */
import type { EnvInfo, Job, SiteScan } from "../../shared/api.ts";
import { HttpError, baseName, cleanRel, dirOf } from "../../shared/files.ts";
import { jobRunner } from "../../shared/jobs.ts";
import { canClearWhite, clearWhiteEdges } from "../../shared/whiteout.ts";
import type { AssetInfo } from "../../shared/schema.ts";
import type { api as http } from "../api.ts";
import { ctx2d, logoInfo, pixels, release, toBlob } from "./media.ts";
import * as P from "./projects.ts";
import { keepStorage, vfs } from "./vfs.ts";

const runner = jobRunner(1);
/* the builder polls jobs: hand back a copy, as a server would */
const snap = <R>(job: Job<R>): { job: Job<R> } => ({ job: structuredClone(job) });

const env: EnvInfo = { ffmpeg: true, ffprobe: true, poppler: true, zip: true, root: "", web: true, whisper: false, whisperModel: null };

async function clearWhite(slug: string, path: string): Promise<{ asset: AssetInfo; changed: boolean }> {
  const rel = cleanRel(path);
  const blob = await vfs.blob(P.inProject(slug, rel));
  if (!blob) throw new HttpError(404, `No file “${rel}” in the project.`);
  const same = async () => ({ asset: (await P.knownAsset(slug, rel)) || (await P.registerAsset(slug, rel)), changed: false });
  if (!canClearWhite(rel)) return same();
  let pic: Awaited<ReturnType<typeof pixels>>;
  try { pic = await pixels(blob); } catch { return same(); }
  try {
    if (pic.w * pic.h > 36e6 || !clearWhiteEdges(pic.data.data, pic.w, pic.h).changed) return same();
    ctx2d(pic.canvas).putImageData(pic.data, 0, 0);
    const dir = dirOf(rel);
    const out = `${dir ? dir + "/" : ""}${baseName(rel)}-clear.png`;
    return { asset: await P.writeAsset(slug, out, await toBlob(pic.canvas, "image/png"), { original: rel }), changed: true };
  } finally {
    release(pic.canvas);
  }
}

const noScan = (url: string): SiteScan => ({
  url, blocked: "A browser can’t read another site’s pages, so the website scan only runs in the builder on a computer. Add the logos and colors here, or drop the print PDF and logo files to fill them in.",
  name: null, shortName: null, logos: [], colors: [], fonts: { body: null, title: null, found: [] }, links: [], notes: [],
});

export const backend: typeof http = {
  env: async () => { keepStorage(); return env; },
  list: async () => ({ projects: await P.listProjects() }),
  create: (req) => P.createProject(req),
  get: (slug) => P.readProject(slug),
  save: (p) => P.updateProject(p),
  remove: async (slug) => { await P.deleteProject(slug); return { ok: true }; },
  upload: (slug, file, dir, onProgress) => P.upload(slug, file, dir, onProgress),
  copyFiles: (slug, req) => P.copyFilesFrom(slug, req),

  video: async (slug, req) => {
    if (!(await P.projectExists(slug))) throw new HttpError(404, `No project “${slug}”.`);
    const v = await import("./video.ts");
    return snap(runner.startJob("video", v.VIDEO_STEPS, (ctx) => v.processVideo(slug, req, ctx)));
  },
  poster: async (slug, req) => (await import("./video.ts")).makePoster(slug, req),
  pdf: async (slug, req) => {
    if (!(await vfs.has(P.inProject(slug, req?.source)))) throw new HttpError(404, `No file “${req?.source}” in the project.`);
    const pdf = await import("./pdf.ts");
    return snap(runner.startJob("pdf", [pdf.PDF_READ, pdf.PDF_DONE], (ctx) => pdf.processPdf(slug, req.source, ctx)));
  },
  pdfBrand: async (slug, req) => (await import("./pdf.ts")).pdfBrand(slug, req),
  qr: async (slug, req) => (await import("./qr.ts")).makeQr(slug, req),
  burnQr: async (slug, req) => (await import("./qr.ts")).burnQr(slug, req),
  exportSite: async (slug, req) => {
    P.projectDir(slug);
    const ex = await import("./export.ts");
    return snap(runner.startJob("export", ex.EXPORT_STEPS, (ctx) => ex.runExport(slug, req, ctx)));
  },
  job: async (id) => {
    const j = runner.getJob(id);
    if (!j) throw new HttpError(404, "That job is gone. The page was reloaded while it ran: start it again.");
    return structuredClone(j);
  },

  clients: async () => ({ clients: await P.listClients() }),
  saveClient: (from) => P.saveClient(from),
  removeClient: async (slug) => { await P.deleteClient(slug); return { ok: true }; },
  useClient: (slug, client) => P.useClient(slug, client),
  logoInfo: (slug, paths) => logoInfo(async (rel) => {
    const asset = await P.registerAsset(slug, rel);
    const blob = await vfs.blob(P.inProject(slug, asset.path));
    return blob ? { blob, w: asset.w || 0, h: asset.h || 0, path: asset.path } : null;
  }, paths),
  clearWhite,

  /* what only a computer running the builder can do */
  scanSite: async (_slug, req) => noScan(String(req?.url || "")),
  transcribe: async () => { throw new HttpError(400, "Automatic transcripts need the builder running on a computer. Add an SRT, VTT or text file instead."); },
  reveal: async () => { throw new HttpError(400, "There’s no folder to show: this campaign is kept in the browser. Download the zip instead."); },
};
