/* File names, kinds and types: one set of rules for the server and for the browser version. Nothing here touches a
   disk; paths are plain strings with forward slashes. */
import type { AssetInfo } from "./schema.ts";
import { slugify } from "./rich.ts";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const isSlug = (s: unknown): s is string => typeof s === "string" && SLUG_RE.test(s);

/* path.basename / extname / stem, for forward- or back-slashed names */
export const baseOf = (file: string) => String(file || "").replace(/\\/g, "/").split("/").pop() || "";
export const extOf = (file: string) => { const b = baseOf(file), i = b.lastIndexOf("."); return i > 0 ? b.slice(i) : ""; };
export const stemOf = (file: string) => { const b = baseOf(file), e = extOf(b); return e ? b.slice(0, -e.length) : b; };
export const dirOf = (file: string) => { const i = file.lastIndexOf("/"); return i < 0 ? "" : file.slice(0, i); };
/* the file's name without its extension, safe for a new file name */
export const baseName = (rel: string) => slugify(stemOf(rel));

export const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  pdf: "application/pdf",
  zip: "application/zip",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};
export const mimeOf = (file: string) => MIME[extOf(file).slice(1).toLowerCase()] || "application/octet-stream";

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif"]);
const VIDEO_EXT = new Set(["mp4", "m4v", "mov", "webm", "mkv", "avi"]);
export function assetKind(file: string): AssetInfo["kind"] {
  const ext = extOf(file).slice(1).toLowerCase();
  if (ext === "svg") return "svg";
  if (ext === "pdf") return "pdf";
  if (IMAGE_EXT.has(ext)) return "image";
  if (VIDEO_EXT.has(ext)) return "video";
  return "other";
}

/* width/height from an SVG's attributes, falling back to the viewBox */
export function svgSize(text: string): { w: number; h: number } | null {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!tag) return null;
  const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
  const num = (s?: string) => {
    if (!s) return 0;
    const m = /^\s*([\d.]+)\s*(px)?\s*$/i.exec(s);
    return m ? Number(m[1]) : 0;
  };
  let w = num(attr("width")), h = num(attr("height"));
  const vb = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (vb && vb.length === 4 && vb.every(Number.isFinite)) {
    if (!w && !h) { w = vb[2]; h = vb[3]; }
    else if (!w && vb[3]) w = (h * vb[2]) / vb[3];
    else if (!h && vb[2]) h = (w * vb[3]) / vb[2];
  }
  return w && h ? { w: Math.round(w * 100) / 100, h: Math.round(h * 100) / 100 } : null;
}

/* ---------- uploads ---------- */

export const DEFAULT_DIR: Record<AssetInfo["kind"], string> = {
  image: "assets/images", svg: "assets/images", video: "uploads", pdf: "uploads", other: "uploads",
};

export function sanitizeName(name: string): string {
  const base = baseOf(String(name || ""));
  const rawExt = extOf(base);
  const ext = rawExt.toLowerCase().replace(/[^a-z0-9.]/g, "");
  const stem = (rawExt ? base.slice(0, -rawExt.length) : base)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80);
  return (stem || "file") + ext;
}

/* The project folder an upload lands in: the ?dir= it asked for, or the default for its kind */
export function uploadDir(dirParam: string | null | undefined, kind: AssetInfo["kind"]): string {
  if (!dirParam) return DEFAULT_DIR[kind];
  const clean = dirParam.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const segs = clean.split("/").filter(Boolean);
  if (!segs.length) return DEFAULT_DIR[kind];
  if (segs.some((s) => s === ".." || s.startsWith(".") || !/^[A-Za-z0-9._-]+$/.test(s)))
    throw new HttpError(400, `Bad upload folder “${dirParam}”.`);
  const rel = segs.join("/");
  return /^(assets|uploads|qr)(\/|$)/.test(rel) ? rel : `assets/${rel}`;
}

/* A project-relative path, cleaned; refuses anything that climbs out of the folder */
export function cleanRel(rel: unknown): string {
  if (typeof rel !== "string" || !rel.trim()) throw new HttpError(400, "Missing file path.");
  const clean = rel.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!clean || clean.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) throw new HttpError(400, `Bad path “${rel}”.`);
  return clean;
}

/* ---------- export ---------- */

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

export const safeVersion = (v: string) => String(v || "build").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "") || "build";
