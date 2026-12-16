/* Static file serving for /files, /exports and /runtime: MIME types, a path-traversal guard, ETags with 304,
   and byte-range requests (206/416), which Chrome needs to seek in <video>. */
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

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
};

export const mimeOf = (file: string) => MIME[path.extname(file).slice(1).toLowerCase()] || "application/octet-stream";

/* Resolve a URL-ish relative path inside base. Returns null when it would escape base or is malformed. */
export function safeJoin(base: string, rel: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(rel); } catch { return null; }
  if (decoded.includes("\0")) return null;
  const root = path.resolve(base);
  const abs = path.resolve(root, "." + path.sep + decoded.replace(/\\/g, "/"));
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

export const isInside = (base: string, abs: string) => {
  const root = path.resolve(base);
  const p = path.resolve(abs);
  return p === root || p.startsWith(root + path.sep);
};

interface ByteRange { start: number; end: number }

/* Parse a single "bytes=" range. undefined = no usable Range header (serve 200); null = unsatisfiable (416). */
export function parseRange(header: string | undefined, size: number): ByteRange | null | undefined {
  if (!header) return undefined;
  const m = /^bytes=\s*(\d*)\s*-\s*(\d*)\s*(,.*)?$/i.exec(header.trim());
  if (!m) return undefined;
  const [, a, b] = m;
  if (a === "" && b === "") return undefined;
  let start: number, end: number;
  if (a === "") {
    const n = Number(b);
    if (n === 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
    if (b !== "" && Number(b) < start) return undefined; // syntactically invalid: ignore the header
  }
  if (start >= size || size === 0) return null;
  return { start, end };
}

export interface SendOpts { index?: boolean; cacheControl?: string }

/* Serve one file (or a directory's index.html when opts.index). Responds 404 when it does not exist. */
export async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, opts: SendOpts = {}): Promise<void> {
  let abs = file;
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(abs);
    if (st.isDirectory()) {
      if (!opts.index) return notFound(res);
      abs = path.join(abs, "index.html");
      st = await fs.promises.stat(abs);
    }
    if (!st.isFile()) return notFound(res);
  } catch {
    return notFound(res);
  }

  const size = st.size;
  const etag = `"${size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  res.setHeader("Content-Type", mimeOf(abs));
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("ETag", etag);
  res.setHeader("Last-Modified", st.mtime.toUTCString());
  res.setHeader("Cache-Control", opts.cacheControl || "no-cache");

  const inm = req.headers["if-none-match"];
  if (inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
    res.statusCode = 304;
    res.end();
    return;
  }

  let range = parseRange(req.headers.range, size);
  const ifRange = String(req.headers["if-range"] || "").trim();
  if (range !== undefined && ifRange && ifRange !== etag && ifRange !== st.mtime.toUTCString()) range = undefined;

  if (range === null) {
    res.statusCode = 416;
    res.setHeader("Content-Range", `bytes */${size}`);
    res.setHeader("Content-Length", "0");
    res.end();
    return;
  }

  let start = 0, end = size - 1;
  if (range) {
    ({ start, end } = range);
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  } else {
    res.statusCode = 200;
  }
  const len = size === 0 ? 0 : end - start + 1;
  res.setHeader("Content-Length", String(len));
  if (req.method === "HEAD" || len === 0) { res.end(); return; }

  await new Promise<void>((resolve) => {
    const stream = fs.createReadStream(abs, { start, end });
    stream.on("error", () => { if (!res.headersSent) res.statusCode = 500; res.destroy(); resolve(); });
    res.on("close", () => { stream.destroy(); resolve(); });
    stream.on("end", () => resolve());
    stream.pipe(res);
  });
}

export function notFound(res: ServerResponse, msg = "Not found") {
  res.statusCode = 404;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(msg);
}
