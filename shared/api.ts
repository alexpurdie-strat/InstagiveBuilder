/* The builder <-> server contract. Routes are mounted on the Vite dev server by server/plugin.ts.

   GET    /api/env                                  -> EnvInfo
   GET    /api/projects                             -> { projects: ProjectSummary[] }
   POST   /api/projects            CreateProjectReq -> Project
   GET    /api/projects/:slug                       -> Project   (project.json + assets.json + export.json merged)
   PUT    /api/projects/:slug      Project          -> { updatedAt }  (writes name, config, qa only; assets/lastExport are server-owned)
   DELETE /api/projects/:slug                       -> { ok }    (moves the folder to projects/.trash/)
   POST   /api/projects/:slug/upload?name=&dir=     raw file body -> { asset: AssetInfo }
   POST   /api/projects/:slug/video    VideoReq     -> { job: Job }   result: VideoResult
   POST   /api/projects/:slug/poster   PosterReq    -> { asset: AssetInfo }
   POST   /api/projects/:slug/pdf      PdfReq       -> { job: Job }   result: PdfResult
   POST   /api/projects/:slug/pdf-brand PdfBrandReq -> PdfBrand   (the logo and main color, read off the print art)
   POST   /api/projects/:slug/qr       QrReq        -> QrResult
   POST   /api/projects/:slug/burn-qr  BurnQrReq    -> { asset: AssetInfo }
   POST   /api/projects/:slug/export   ExportReq    -> { job: Job }   result: ExportInfo
   GET    /api/clients                              -> { clients: ClientSummary[] }   (saved clients, in clients/)
   POST   /api/clients             { from: slug }   -> ClientSummary   (keep a campaign's client parts; replaces the same client)
   DELETE /api/clients/:slug                        -> { ok }    (moves the folder to clients/.trash/)
   POST   /api/projects/:slug/use-client { client } -> UseClientResult   (copy a saved client's files in; returns its parts)
   POST   /api/projects/:slug/logo-info { paths }   -> { logos: SiteLogo[] }  (uploaded logo files: shape, colors, slot)
   POST   /api/projects/:slug/clear-white { path }  -> { asset: AssetInfo; changed }  (a logo mark with its white box cleared)
   POST   /api/projects/:slug/scan-site ScanSiteReq -> SiteScan   (reads the client's site; logos land in uploads/site/)
   POST   /api/projects/:slug/transcribe TranscribeReq -> { job: Job }   result: TranscribeResult (whisper.cpp, on this machine)
   POST   /api/projects/:slug/copy-files CopyFilesReq  -> { assets: AssetInfo[] }  (another campaign's files, same paths)
   GET    /api/jobs/:id                             -> Job
   POST   /api/reveal                  { path }     -> { ok }    (macOS Finder; only inside projects/ or exports/)

   GET /files/:slug/<path>     static from projects/<slug>/ (Range requests, ETag)
   GET /exports/:slug/<path>   static from exports/<slug>/site/ (Range requests)
   GET /runtime/<path>         static from runtime/
   GET /preview/:slug          the Instagive page rendered from the saved config, in preview mode */

import type { AssetInfo, Config, ExportInfo, Piece, ProcessInfo, Project, QrSpot, VideoProbe } from "./schema.ts";

export interface EnvInfo {
  ffmpeg: boolean; ffprobe: boolean; poppler: boolean; zip: boolean; root: string;
  web?: boolean;               // the browser version: files are read and kept in the browser, with no server behind it
  whisper: boolean;            // whisper.cpp and a speech model are both present
  whisperModel: string | null; // e.g. "small.en"
}
export interface CopyFilesReq { from: string; paths: string[] }
export interface TranscribeReq { source: string; lang?: string; prompt?: string }
export interface TranscribeResult { srt: string; model: string; lang: string }
export interface ProjectSummary {
  slug: string; name: string; orgName: string; campaign: string; primary: string; updatedAt: string;
  stories: number; pieces: number; logo: string | null;
}
/* A saved client: the brand, gift form, checkout, thank-you and payment page, kept for the next campaign */
export interface ClientSummary { slug: string; name: string; shortName: string; primary: string; logo: string | null; savedAt: string; from: string }
export interface UseClientResult { name: string; config: Config; assets: AssetInfo[] }
export interface CreateProjectReq { name: string; from?: "blank" | string } // "blank" or a slug to duplicate

export interface JobStep { label: string; status: "pending" | "running" | "done" | "skipped" | "error"; detail?: string }
export interface Job<R = any> {
  id: string; kind: "video" | "pdf" | "export" | "transcribe"; status: "queued" | "running" | "done" | "error";
  steps: JobStep[]; progress: number; // 0..1 for the current long step
  log: string[]; result?: R; error?: string; startedAt: string; finishedAt?: string;
}

export interface VideoReq { storyId: string; source: string; startAt: number }
export interface VideoResult {
  storyId: string; video: string; poster: string; dur: number; // ms
  processing: ProcessInfo; sourceProbe: VideoProbe;
}
export interface PosterReq { video: string; t: number } // seconds
export interface PdfReq { source: string }
export interface PdfPage {
  page: number; img: string; pxW: number; pxH: number; w: number; h: number; // w/h inches (TrimBox)
  text: string;     // printed text inside the trim, blocks separated by blank lines
  heads: string[];  // the largest lines on the page (headline candidates)
}
export interface PdfResult { pages: PdfPage[] }
/* Brand from the print art: guesses, for a look. The logo is a crop of the page as printed (uploads/print/). */
export interface PdfBrandReq { source: string; org?: string }
export interface PdfBrand {
  logo: { file: string; w: number; h: number; page: number; why: string; asset: AssetInfo } | null;
  colors: { hex: string; share: number }[]; // the flat colors the art uses most, strongest first
  primary: string | null;                   // the one that can carry the Give button's white text
  note: string | null;                      // why there's no logo, in plain words
}
export interface QrReq { url: string; ink: string; level: "L" | "M" | "Q" | "H" }
export interface QrResult { file: string; png: string; rounded: string; version: number; modules: number; url: string }
export interface BurnQrReq { pieceId: string; img: string; spot: QrSpot; url: string; ink: string; level: "L" | "M" | "Q" | "H" }
export interface ExportReq { config?: Config }

/* Website scan: candidates only. The builder shows them for review before anything is applied. */
export interface ScanSiteReq { url: string }
export interface SiteLogo {
  file: string; w: number; h: number; from: string;
  shape: "wide" | "square"; light: boolean; solid: boolean; colors: string[];
  suggest: "logoColor" | "mark" | "logoWhite" | null;
}
export interface SiteColor { hex: string; score: number; from: string[] }
export interface SiteFont { name: string; use: string; google: boolean }
export interface SiteLink { kind: "donate" | "contact" | "ways" | "policy" | "faq"; label: string; url: string }
export interface SiteScan {
  url: string;
  blocked: string | null;     // why the page couldn't be read, with what to do instead
  name: string | null; shortName: string | null;
  logos: SiteLogo[];
  colors: SiteColor[];
  fonts: { body: SiteFont | null; title: SiteFont | null; found: string[] };
  links: SiteLink[];
  notes: string[];
}

export type { AssetInfo, ExportInfo, Piece, Project };
