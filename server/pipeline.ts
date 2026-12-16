/* The asset pipeline (blueprint §5, §14.3): probing, uploads, an in-memory job manager, story video processing
   (re-encode, trim, two-pass loudnorm, poster), print PDF -> JPEGs cropped to the trim, QR codes and QR burn-in.
   Every external tool runs through spawn() with an argument array; nothing goes through a shell. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import QRCode from "qrcode";
import type { AssetInfo, ProcessInfo, VideoProbe } from "../shared/schema.ts";
import type {
  BurnQrReq, Job, JobStep, PdfPage, PdfReq, PdfResult, PosterReq, QrReq, QrResult, VideoReq, VideoResult,
} from "../shared/api.ts";
import { assetKind, baseName, sanitizeName, svgSize, uploadDir } from "../shared/files.ts";
import { canClearWhite, clearWhiteEdges } from "../shared/whiteout.ts";
import { jobRunner, type JobCtx } from "../shared/jobs.ts";
import { pageText, parseBboxLayout, trimCrop, trimInches, type Box, type PageBoxes, type TextBlocks } from "../shared/pdftext.ts";
import { checkQr, qrPlacement, qrRoundedSvg, qrSquareSvg } from "../shared/qrsvg.ts";
import { marksNote, pageBoxes, trimLabel, type Pixels } from "../shared/trimmarks.ts";
import { HttpError, exists, projectDir, readJson, registerAsset, resolveInProject, toRel } from "./projects.ts";

export { assetKind, sanitizeName, svgSize, trimCrop };
export type { PageBoxes };

/* ---------- processes ---------- */

const EXTRA_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
function childEnv(): NodeJS.ProcessEnv {
  const parts = (process.env.PATH || "").split(":").filter(Boolean);
  for (const p of EXTRA_PATH) if (!parts.includes(p)) parts.push(p);
  return { ...process.env, PATH: parts.join(":") };
}

export interface RunOpts {
  cwd?: string;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  log?: (line: string) => void;
}
export interface RunResult { code: number; stdout: string; stderr: string }

/* Run a binary with an argument array. Rejects on spawn failure or a non-zero exit. */
export function run(cmd: string, args: string[], opts: RunOpts = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    opts.log?.(`$ ${cmd} ${args.map((a) => (/[\s'"]/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, env: childEnv(), stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      reject(e);
      return;
    }
    let stdout = "", stderr = "", outBuf = "", errBuf = "";
    const lines = (buf: string, chunk: string, cb?: (l: string) => void) => {
      buf += chunk;
      const parts = buf.split(/\r?\n|\r/);
      const rest = parts.pop() ?? "";
      if (cb) for (const l of parts) if (l.trim()) cb(l);
      return rest;
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      if (stdout.length < 4e6) stdout += d;
      outBuf = lines(outBuf, d, opts.onStdoutLine);
    });
    child.stderr.on("data", (d: string) => {
      stderr += d;
      if (stderr.length > 2e6) stderr = stderr.slice(-1e6);
      errBuf = lines(errBuf, d, opts.onStderrLine);
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      reject(e.code === "ENOENT" ? new Error(`${cmd} isn't installed (or isn't on PATH).`) : e);
    });
    child.on("close", (code) => {
      if (outBuf.trim()) opts.onStdoutLine?.(outBuf);
      if (errBuf.trim()) opts.onStderrLine?.(errBuf);
      if (code === 0) resolve({ code, stdout, stderr });
      else {
        const tail = stderr.trim().split("\n").slice(-6).join("\n");
        reject(new Error(`${cmd} exited with code ${code}${tail ? `: ${tail}` : ""}`));
      }
    });
  });
}

/* Spawn once and report whether the binary exists (any exit code counts). */
export function hasBinary(cmd: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { env: childEnv(), stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("close", () => resolve(true));
    } catch {
      resolve(false);
    }
  });
}

/* ---------- probing ---------- */

interface FullProbe { probe: VideoProbe; rotation: number }

async function probeFull(file: string): Promise<FullProbe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
  const j = JSON.parse(stdout || "{}");
  const streams: any[] = j.streams || [];
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic) || streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  let rotation = 0;
  if (v) {
    const tag = Number(v.tags?.rotate);
    const side = (v.side_data_list || []).find((d: any) => d.rotation !== undefined);
    rotation = Number.isFinite(tag) && tag ? tag : side ? Number(side.rotation) || 0 : 0;
    rotation = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  }
  let width = Number(v?.width) || 0, height = Number(v?.height) || 0;
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  const duration = Number(j.format?.duration) || Number(v?.duration) || 0;
  const probe: VideoProbe = {
    codec: v?.codec_name || "",
    width, height,
    pixFmt: v?.pix_fmt || "",
    duration: Math.round(duration * 1000) / 1000,
    hasAudio: !!a,
  };
  if (a?.codec_name) probe.audioCodec = a.codec_name;
  const size = Number(j.format?.size);
  if (size) probe.sizeBytes = size;
  return { probe, rotation };
}

export async function probe(file: string): Promise<VideoProbe> {
  return (await probeFull(file)).probe;
}

/* Pixel size of a raster image via ffprobe */
export async function imageSize(file: string): Promise<{ w: number; h: number }> {
  const p = await probe(file);
  if (!p.width || !p.height) throw new Error(`Can't read the pixel size of ${path.basename(file)}.`);
  return { w: p.width, h: p.height };
}

/* What registerAsset records about a file */
export async function measureAsset(abs: string): Promise<{ kind: AssetInfo["kind"]; w?: number; h?: number; duration?: number }> {
  const kind = assetKind(abs);
  try {
    if (kind === "svg") {
      const fd = await fs.promises.open(abs, "r");
      try {
        const buf = Buffer.alloc(16384);
        const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
        const s = svgSize(buf.subarray(0, bytesRead).toString("utf8"));
        return s ? { kind, w: s.w, h: s.h } : { kind };
      } finally {
        await fd.close();
      }
    }
    if (kind === "image") {
      const s = await imageSize(abs);
      return { kind, w: s.w, h: s.h };
    }
    if (kind === "video") {
      const p = await probe(abs);
      return { kind, w: p.width || undefined, h: p.height || undefined, duration: p.duration || undefined };
    }
  } catch (e) {
    console.warn(`[instagive] couldn't probe ${abs}: ${(e as Error).message}`);
  }
  return { kind };
}

/* True when the MP4's moov atom comes before mdat (+faststart) */
async function isFaststart(file: string): Promise<boolean> {
  const fd = await fs.promises.open(file, "r");
  try {
    const size = (await fd.stat()).size;
    let pos = 0;
    const hdr = Buffer.alloc(16);
    while (pos + 8 <= size) {
      await fd.read(hdr, 0, 16, pos);
      let len = hdr.readUInt32BE(0);
      const type = hdr.toString("latin1", 4, 8);
      if (type === "moov") return true;
      if (type === "mdat") return false;
      if (len === 1) len = Number(hdr.readBigUInt64BE(8));
      else if (len === 0) return false;
      if (len < 8) return false;
      pos += len;
    }
    return false;
  } finally {
    await fd.close();
  }
}

/* ---------- jobs ---------- */

const runner = jobRunner(2);
export const getJob = runner.getJob;
export const startJob = runner.startJob;
export type { JobCtx };

/* ffmpeg -progress pipe:1 parser: out_time_us against the expected duration (seconds) */
function progressParser(ctx: JobCtx, durationSec: number) {
  return (line: string) => {
    const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
    if (m && durationSec > 0) ctx.progress(Number(m[1]) / 1e6 / durationSec);
  };
}

/* the last {...} JSON block ffmpeg's loudnorm prints to stderr */
function parseLoudnorm(stderr: string): Record<string, string> {
  const end = stderr.lastIndexOf("}");
  const start = stderr.lastIndexOf("{", end);
  if (start < 0 || end < 0) throw new Error("loudnorm printed no measurement.");
  return JSON.parse(stderr.slice(start, end + 1));
}

const num = (s: string | undefined) => (s === undefined ? NaN : s.trim() === "-inf" ? -Infinity : s.trim() === "inf" ? Infinity : Number(s));
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtS = (s: number) => `${r1(s)} s`;
const describe = (p: VideoProbe) =>
  `${p.codec || "?"} ${p.width}×${p.height} ${p.pixFmt || ""}, ${fmtS(p.duration)}${p.hasAudio ? `, audio ${p.audioCodec || "?"}` : ", no audio"}`.replace(/\s+,/g, ",");

const stamp = () => Date.now().toString(36);

/* ---------- uploads ---------- */

/* Hard-link the finished temp file to the first free name (name, name-2, name-3, …): never overwrites. */
async function claimName(tmp: string, dir: string, name: string): Promise<string> {
  const ext = path.extname(name), stem = path.basename(name, ext);
  for (let n = 1; n < 10000; n++) {
    const target = path.join(dir, n === 1 ? name : `${stem}-${n}${ext}`);
    try {
      await fs.promises.link(tmp, target);
      await fs.promises.unlink(tmp);
      return target;
    } catch (e: any) {
      if (e?.code !== "EEXIST") throw e;
    }
  }
  throw new Error("No free file name.");
}

/* POST /api/projects/:slug/upload?name=&dir=  (raw body) */
export async function handleUpload(slug: string, req: IncomingMessage, query: URLSearchParams): Promise<{ asset: AssetInfo }> {
  const projDir = projectDir(slug);
  if (!(await exists(path.join(projDir, "project.json")))) throw new HttpError(404, `No project “${slug}”.`);
  const name = sanitizeName(query.get("name") || "");
  const kind = assetKind(name);
  const relDir = uploadDir(query.get("dir"), kind);
  const absDir = resolveInProject(slug, relDir);
  await fs.promises.mkdir(absDir, { recursive: true });
  const tmp = path.join(absDir, `.upload-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  try {
    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(tmp);
      let failed = false;
      const fail = (e: Error) => { if (failed) return; failed = true; out.destroy(); reject(e); };
      req.on("aborted", () => fail(new Error("Upload aborted.")));
      req.on("error", fail);
      out.on("error", fail);
      out.on("finish", () => { if (!failed) resolve(); });
      req.pipe(out);
    });
    const st = await fs.promises.stat(tmp);
    if (!st.size) throw new HttpError(400, "The upload was empty.");
    const final = await claimName(tmp, absDir, name);
    const asset = await registerAsset(slug, toRel(slug, final), { original: query.get("name") || name });
    return { asset };
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

/* ---------- story video ---------- */

const V_PROBE = "Probe source";
const V_ENC = "Re-encode to 720×1280 H.264";
const V_MEASURE = "Measure loudness";
const V_NORM = "Normalize to −16 LUFS";
const V_POSTER = "Extract poster";
const V_VERIFY = "Verify";
const LOUDNORM = "loudnorm=I=-16:TP=-1.5:LRA=11";

export function startVideoJob(slug: string, body: any): Job<VideoResult> {
  const req = body as VideoReq;
  if (!req || typeof req.storyId !== "string" || !req.storyId) throw new HttpError(400, "storyId is required.");
  const src = resolveInProject(slug, req.source);
  const startAt = Math.max(0, Number(req.startAt) || 0);
  if (!fs.existsSync(src)) throw new HttpError(404, `No file “${req.source}” in the project.`);
  return startJob<VideoResult>("video", [V_PROBE, V_ENC, V_MEASURE, V_NORM, V_POSTER, V_VERIFY], (ctx) =>
    processVideo(slug, req.storyId, src, startAt, ctx));
}

async function processVideo(slug: string, storyId: string, src: string, startAt: number, ctx: JobCtx): Promise<VideoResult> {
  const log = (l: string) => ctx.log(l);
  const quiet = (l: string) => { if (!/^\s*(frame=|size=|\[out#)/.test(l)) ctx.log(l); };
  const notes: string[] = [];
  const dir = path.join(projectDir(slug), "assets", "videos");
  await fs.promises.mkdir(dir, { recursive: true });
  const base = `${baseName(src)}-${stamp()}`;
  const outVideo = path.join(dir, `${base}.mp4`);
  const outPoster = path.join(dir, `${base}.jpg`);
  const tmpEnc = path.join(dir, `.${base}.enc.mp4`);
  const temps = [tmpEnc];

  try {
    /* 1. probe */
    ctx.start(V_PROBE);
    const { probe: sp, rotation } = await probeFull(src);
    if (!sp.codec || !sp.width) throw new Error("The source has no video stream.");
    if (startAt >= sp.duration - 0.5) throw new Error(`Start time ${startAt} s is past the end of the ${fmtS(sp.duration)} source.`);
    ctx.done(V_PROBE, describe(sp) + (rotation ? `, rotated ${rotation}°` : ""));

    /* 2. re-encode (also trims) */
    const reasons: string[] = [];
    if (sp.codec !== "h264") reasons.push(`codec is ${sp.codec}`);
    if (sp.width !== 720 || sp.height !== 1280) reasons.push(`size is ${sp.width}×${sp.height}`);
    if (sp.pixFmt !== "yuv420p") reasons.push(`pixel format is ${sp.pixFmt}`);
    if (rotation) reasons.push(`rotated ${rotation}°`);
    if (startAt > 0) reasons.push(`trimming from ${fmtS(startAt)}`);
    const reencode = reasons.length > 0;
    let work = src;
    let workProbe = sp;
    if (reencode) {
      ctx.start(V_ENC, reasons.join(", "));
      const args = ["-y", "-hide_banner", "-nostats", "-v", "error", "-progress", "pipe:1"];
      if (startAt > 0) args.push("-ss", String(startAt));
      args.push("-i", src, "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1",
        "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", tmpEnc);
      await run("ffmpeg", args, { log, onStderrLine: quiet, onStdoutLine: progressParser(ctx, sp.duration - startAt) });
      work = tmpEnc;
      workProbe = await probe(tmpEnc);
      const ratio = sp.width / sp.height;
      notes.push(`Re-encoded ${sp.codec} ${sp.width}×${sp.height} to 720×1280 H.264 (CRF 20, yuv420p): ${reasons.join(", ")}.`);
      if (Math.abs(ratio / (9 / 16) - 1) > 0.02) notes.push(`The source is ${sp.width}×${sp.height}, not 9:16, so it was center-cropped.`);
      if (startAt > 0) notes.push(`Trimmed the first ${fmtS(startAt)}.`);
      ctx.done(V_ENC, `${reasons.join(", ")} → ${fmtS(workProbe.duration)}`);
    } else {
      ctx.skip(V_ENC, "Already 720×1280 H.264 yuv420p");
      notes.push("Copied the H.264 stream untouched.");
    }

    /* 3–4. loudness */
    let loudness: ProcessInfo["loudness"] = null;
    const finishCopy = async (reason: string) => {
      // no loudness change: copy streams with +faststart (re-encode audio only when it isn't AAC)
      if (work === tmpEnc) {
        await fs.promises.rename(tmpEnc, outVideo);
        return;
      }
      const args = ["-y", "-hide_banner", "-nostats", "-v", "error", "-i", work, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy"];
      if (workProbe.hasAudio && workProbe.audioCodec !== "aac") args.push("-c:a", "aac", "-b:a", "160k");
      else args.push("-c:a", "copy");
      args.push("-movflags", "+faststart", outVideo);
      await run("ffmpeg", args, { log, onStderrLine: quiet });
      ctx.log(reason);
    };

    if (!workProbe.hasAudio) {
      ctx.skip(V_MEASURE, "No audio stream");
      ctx.skip(V_NORM, "No audio stream");
      notes.push("No audio track.");
      await finishCopy("Copied with +faststart (no audio).");
    } else {
      ctx.start(V_MEASURE);
      const m1 = await run("ffmpeg", ["-hide_banner", "-nostats", "-progress", "pipe:1", "-i", work, "-map", "0:a:0", "-vn",
        "-af", `${LOUDNORM}:print_format=json`, "-f", "null", "-"], { log, onStdoutLine: progressParser(ctx, workProbe.duration) });
      const meas = parseLoudnorm(m1.stderr);
      const inputI = num(meas.input_i), inputTP = num(meas.input_tp);
      ctx.done(V_MEASURE, Number.isFinite(inputI) ? `${r1(inputI)} LUFS, ${r1(inputTP)} dBTP, LRA ${r1(num(meas.input_lra))}` : "Silent");
      ctx.log(`Measured: I ${meas.input_i} LUFS, TP ${meas.input_tp} dBTP, LRA ${meas.input_lra}, thresh ${meas.input_thresh}, offset ${meas.target_offset}`);

      if (!Number.isFinite(inputI) || inputI < -70) {
        ctx.start(V_NORM);
        await finishCopy("Silent audio: copied with +faststart.");
        ctx.skip(V_NORM, "Silent audio track: left as is");
        notes.push("The audio track is silent; loudness was left alone.");
        loudness = { inputI: Number.isFinite(inputI) ? r2(inputI) : -70, inputTP: Number.isFinite(inputTP) ? r2(inputTP) : -70 };
      } else {
        ctx.start(V_NORM);
        const af = `${LOUDNORM}:measured_I=${meas.input_i}:measured_TP=${meas.input_tp}:measured_LRA=${meas.input_lra}` +
          `:measured_thresh=${meas.input_thresh}:offset=${meas.target_offset}:linear=true:print_format=json,` +
          // level=false: alimiter's auto-level (on by default in ffmpeg ≥ 5) would push the gain back up to 0 dBFS
          `alimiter=limit=0.89:level=false`;
        const m2 = await run("ffmpeg", ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1", "-i", work,
          "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-af", af, "-ar", "48000", "-c:a", "aac", "-b:a", "160k",
          "-movflags", "+faststart", outVideo], { log, onStdoutLine: progressParser(ctx, workProbe.duration) });
        const out = parseLoudnorm(m2.stderr);
        const outputI = num(out.output_i), outputTP = num(out.output_tp);
        loudness = { inputI: r2(inputI), inputTP: r2(inputTP), outputI: r2(outputI), outputTP: r2(outputTP) };
        const type = out.normalization_type || "linear";
        notes.push(`Loudness ${r1(inputI)} → ${r1(outputI)} LUFS, true peak ${r1(outputTP)} dBTP (${type} loudnorm + limiter at −1 dBFS).`);
        ctx.done(V_NORM, `${r1(inputI)} → ${r1(outputI)} LUFS, ${r1(outputTP)} dBTP (${type})`);
      }
    }

    /* 5. poster */
    ctx.start(V_POSTER);
    const outProbe = await probe(outVideo);
    const t = outProbe.duration > 1.5 ? 1.5 : 0;
    await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-ss", String(t), "-i", outVideo, "-frames:v", "1", "-q:v", "3", outPoster], { log, onStderrLine: log });
    if (!(await exists(outPoster))) throw new Error("ffmpeg wrote no poster frame.");
    ctx.done(V_POSTER, `Frame at ${t} s`);

    /* 6. verify */
    ctx.start(V_VERIFY);
    const problems: string[] = [];
    if (outProbe.codec !== "h264") problems.push(`codec ${outProbe.codec}`);
    if (outProbe.pixFmt !== "yuv420p") problems.push(`pixel format ${outProbe.pixFmt}`);
    if (outProbe.width !== 720 || outProbe.height !== 1280) problems.push(`size ${outProbe.width}×${outProbe.height}`);
    if (outProbe.hasAudio && outProbe.audioCodec !== "aac") problems.push(`audio ${outProbe.audioCodec}`);
    const fast = await isFaststart(outVideo);
    if (!fast) problems.push("moov atom after mdat (no faststart)");
    if (problems.length) throw new Error(`The output doesn't meet the spec: ${problems.join(", ")}.`);
    ctx.done(V_VERIFY, `${describe(outProbe)}, faststart`);

    const rel = toRel(slug, outVideo), posterRel = toRel(slug, outPoster);
    const original = toRel(slug, src);
    await registerAsset(slug, rel, { original });
    await registerAsset(slug, posterRel, { original });
    return {
      storyId,
      video: rel,
      poster: posterRel,
      dur: Math.round(outProbe.duration * 1000),
      processing: { at: new Date().toISOString(), output: outProbe, reencoded: reencode, trimmedFrom: startAt, loudness, notes },
      sourceProbe: sp,
    };
  } catch (e) {
    await fs.promises.rm(outVideo, { force: true });
    await fs.promises.rm(outPoster, { force: true });
    throw e;
  } finally {
    for (const f of temps) await fs.promises.rm(f, { force: true });
  }
}

/* POST /api/projects/:slug/poster: one frame at t seconds */
export async function makePoster(slug: string, body: any): Promise<{ asset: AssetInfo }> {
  const req = body as PosterReq;
  const video = resolveInProject(slug, req?.video);
  if (!(await exists(video))) throw new HttpError(404, `No file “${req.video}” in the project.`);
  const p = await probe(video);
  let t = Math.max(0, Number(req.t) || 0);
  if (p.duration && t > p.duration - 0.05) t = Math.max(0, p.duration - 0.1);
  t = Math.round(t * 100) / 100;
  const dir = path.join(projectDir(slug), "assets", "videos");
  await fs.promises.mkdir(dir, { recursive: true });
  const out = path.join(dir, `${baseName(video)}-poster-${t}.jpg`);
  await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-ss", String(t), "-i", video, "-frames:v", "1", "-q:v", "3", out]);
  if (!(await exists(out))) throw new Error(`No frame at ${t} s.`);
  return { asset: await registerAsset(slug, toRel(slug, out), { original: toRel(slug, video) }) };
}

/* ---------- print PDF ---------- */

/* A gray picture of a page, as pdftoppm -gray writes it (PGM) */
function parsePgm(buf: Buffer): Pixels {
  const tok: string[] = [];
  let i = 0;
  const ws = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
  while (tok.length < 4 && i < buf.length) {
    while (i < buf.length && ws(buf[i])) i++;
    if (buf[i] === 0x23) { while (i < buf.length && buf[i] !== 0x0a) i++; continue; }
    const s = i;
    while (i < buf.length && !ws(buf[i])) i++;
    tok.push(buf.subarray(s, i).toString("ascii"));
  }
  const w = Number(tok[1]), h = Number(tok[2]);
  if (tok[0] !== "P5" || tok[3] !== "255" || !w || !h) throw new Error("Unexpected page image.");
  return { w, h, px: buf.subarray(i + 1, i + 1 + w * h), bpp: 1 };
}

/* The whole page, small and gray, for the crop mark search (shared/trimmarks.ts) */
async function wholePage(src: string, page: number, dpi: number): Promise<Pixels> {
  const base = `${src}.${stamp()}${Math.random().toString(36).slice(2, 6)}.marks-p${page}`;
  const draw = (thin: string[]) => run("pdftoppm", ["-r", String(dpi), "-f", String(page), "-l", String(page), "-gray", ...thin, "-singlefile", src, base]);
  try {
    /* hairlines drawn a full pixel wide; a poppler too old for the option draws them as they are */
    await draw(["-thinlinemode", "solid"]).catch(() => draw([]));
    return parsePgm(await fs.promises.readFile(`${base}.pgm`));
  } finally {
    await fs.promises.rm(`${base}.pgm`, { force: true });
  }
}

/* Where each page is cut: its TrimBox when the file has one inside the page, else its crop marks, else the whole
   page. The import and the logo finder both ask, one after the other, so the last few answers are kept. */
const boxMemo = new Map<string, Promise<PageBoxes[]>>();
export async function readPdfBoxes(src: string): Promise<PageBoxes[]> {
  const st = await fs.promises.stat(src);
  const key = `${src}\n${st.size}\n${st.mtimeMs}`;
  let got = boxMemo.get(key);
  if (!got) {
    got = readBoxes(src);
    boxMemo.set(key, got);
    got.catch(() => boxMemo.delete(key));
    for (const k of boxMemo.keys()) { if (boxMemo.size <= 6) break; boxMemo.delete(k); }
  }
  return structuredClone(await got);
}

async function readBoxes(src: string): Promise<PageBoxes[]> {
  const info = await run("pdfinfo", [src]);
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info.stdout)?.[1]);
  if (!pages) throw new Error("pdfinfo found no pages.");
  const boxes = await run("pdfinfo", ["-box", "-f", "1", "-l", String(pages), src]);
  const out: PageBoxes[] = [];
  for (let p = 1; p <= pages; p++) {
    const box = (name: string): Box | null => {
      const m = new RegExp(`^Page\\s+${p}\\s+${name}:\\s+([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)`, "m").exec(boxes.stdout);
      if (!m) return null;
      const [x0, y0, x1, y1] = m.slice(1).map(Number);
      return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
    };
    const media = box("MediaBox");
    if (!media) throw new Error(`pdfinfo gave no MediaBox for page ${p}.`);
    const rot = Number(new RegExp(`^Page\\s+${p}\\s+rot:\\s+(-?\\d+)`, "m").exec(boxes.stdout)?.[1]) || 0;
    /* pdfinfo reports the page itself for a file with no TrimBox */
    out.push(await pageBoxes(p, media, box("TrimBox"), rot, (b, dpi) => wholePage(src, b.page, dpi)));
  }
  return out;
}

/* The printed text of every page, inside its trim: blocks in reading order, plus the largest lines as
   headline candidates. Feeds alt text and the mailer copy finder; nothing here is required for the art. */
export async function pdfLines(src: string): Promise<TextBlocks[]> {
  const tmp = `${src}.${stamp()}${Math.random().toString(36).slice(2, 6)}.bbox.html`;
  try {
    await run("pdftotext", ["-bbox-layout", "-enc", "UTF-8", src, tmp]);
    return parseBboxLayout(await fs.promises.readFile(tmp, "utf8"));
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

export async function pdfText(src: string, boxes: PageBoxes[]): Promise<Map<number, { text: string; heads: string[] }>> {
  const out = new Map<number, { text: string; heads: string[] }>();
  try {
    (await pdfLines(src)).forEach((pg, i) => { const b = boxes[i]; if (b) out.set(b.page, pageText(pg, b)); });
  } catch (e) {
    console.warn(`[instagive] pdftotext: ${(e as Error).message}`);
  }
  return out;
}

const PDF_READ = "Read page boxes";
const PDF_TEXT = "Read printed text";
const PDF_DONE = "Done";
const pageLabel = (n: number) => `Render page ${n} at 300 dpi`;

export function startPdfJob(slug: string, body: any): Job<PdfResult> {
  const req = body as PdfReq;
  const src = resolveInProject(slug, req?.source);
  if (!fs.existsSync(src)) throw new HttpError(404, `No file “${req.source}” in the project.`);
  return startJob<PdfResult>("pdf", [PDF_READ, PDF_DONE], (ctx) => processPdf(slug, src, ctx));
}

async function processPdf(slug: string, src: string, ctx: JobCtx): Promise<PdfResult> {
  const log = (l: string) => ctx.log(l);
  ctx.start(PDF_READ);
  const pages = await readPdfBoxes(src);
  ctx.setSteps([...pages.map((p) => pageLabel(p.page)), PDF_TEXT, PDF_DONE]);
  for (const p of pages) {
    const tw = (p.trim.x1 - p.trim.x0) / 72, th = (p.trim.y1 - p.trim.y0) / 72;
    ctx.log(`Page ${p.page}: MediaBox ${p.media.x0} ${p.media.y0} ${p.media.x1} ${p.media.y1}, ${trimLabel(p)} ${p.trim.x0} ${p.trim.y0} ${p.trim.x1} ${p.trim.y1} (${r2(tw)}×${r2(th)} in)${p.rot ? `, rotated ${p.rot}°` : ""}`);
  }
  ctx.done(PDF_READ, `${pages.length} page${pages.length === 1 ? "" : "s"}${marksNote(pages)}`);

  const dir = path.join(projectDir(slug), "assets", "mailer");
  await fs.promises.mkdir(dir, { recursive: true });
  const pdfBase = baseName(src);
  const out: PdfPage[] = [];
  for (const p of pages) {
    const label = pageLabel(p.page);
    ctx.start(label);
    const c = trimCrop(p);
    const tmpBase = path.join(dir, `.${pdfBase}-p${p.page}-300-${stamp()}`);
    const final = path.join(dir, `${pdfBase}-p${p.page}.jpg`);
    try {
      await run("pdftoppm", ["-r", "300", "-f", String(p.page), "-l", String(p.page),
        "-x", String(c.x), "-y", String(c.y), "-W", String(c.w), "-H", String(c.h),
        "-jpeg", "-jpegopt", "quality=92", "-singlefile", src, tmpBase], { log });
      ctx.progress(0.6);
      await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-i", `${tmpBase}.jpg`,
        "-vf", "scale='min(2000,iw)':-2", "-q:v", "2", final], { log, onStderrLine: log });
    } finally {
      await fs.promises.rm(`${tmpBase}.jpg`, { force: true });
    }
    const size = await imageSize(final);
    const { w, h } = trimInches(p);
    const rel = toRel(slug, final);
    await registerAsset(slug, rel, { original: toRel(slug, src) });
    out.push({ page: p.page, img: rel, pxW: size.w, pxH: size.h, w, h, text: "", heads: [] });
    ctx.done(label, `${c.w}×${c.h} px crop → ${size.w}×${size.h} (${w}×${h} in)`);
  }
  ctx.start(PDF_TEXT);
  const text = await pdfText(src, pages);
  for (const o of out) Object.assign(o, text.get(o.page) || {});
  const words = out.reduce((n, o) => n + (o.text.match(/\S+/g)?.length || 0), 0);
  ctx.done(PDF_TEXT, words ? `${words} words` : "No text layer (outlined type). Write alt text by hand.");
  ctx.done(PDF_DONE, `${out.length} JPEG${out.length === 1 ? "" : "s"} in assets/mailer`);
  return { pages: out };
}

/* ---------- QR ---------- */

const hash8 = (s: string) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 8);

/* POST /api/projects/:slug/qr */
export async function makeQr(slug: string, body: any): Promise<QrResult> {
  const { url, ink, level } = checkQr(body);
  const dir = path.join(projectDir(slug), "qr");
  if (!(await exists(path.join(projectDir(slug), "project.json")))) throw new HttpError(404, `No project “${slug}”.`);
  await fs.promises.mkdir(dir, { recursive: true });
  const qr = QRCode.create(url, { errorCorrectionLevel: level });
  const name = `qr-${hash8(`${url}|${ink}|${level}`)}`;
  await fs.promises.writeFile(path.join(dir, `${name}.svg`), qrSquareSvg(qr, ink));
  await fs.promises.writeFile(path.join(dir, `${name}-rounded.svg`), qrRoundedSvg(qr, ink));
  await QRCode.toFile(path.join(dir, `${name}.png`), url, {
    type: "png", errorCorrectionLevel: level, margin: 4, width: 1200, color: { dark: ink, light: "#FFFFFF" },
  });
  return { file: `qr/${name}.svg`, png: `qr/${name}.png`, rounded: `qr/${name}-rounded.svg`, version: qr.version, modules: qr.modules.size, url };
}

/* POST /api/projects/:slug/burn-qr: composite a square-module QR into the clean art, centered in the spot */
export async function burnQr(slug: string, body: any): Promise<{ asset: AssetInfo }> {
  const req = body as BurnQrReq;
  const { url, ink, level } = checkQr(req);
  const art = resolveInProject(slug, req?.img);
  if (!(await exists(art))) throw new HttpError(404, `No file “${req.img}” in the project.`);
  const spot = req.spot;
  const { w: W, h: H } = await imageSize(art);
  const qr = QRCode.create(url, { errorCorrectionLevel: level });
  const { X, Y, side } = qrPlacement(W, H, spot, qr.modules.size);

  const dir = path.join(projectDir(slug), "assets", "mailer");
  await fs.promises.mkdir(dir, { recursive: true });
  const h = hash8(`${toRel(slug, art)}|${url}|${ink}|${level}|${[spot.left, spot.top, spot.width, spot.height].join(",")}`);
  const out = path.join(dir, `${baseName(art)}-qr-${h}.jpg`);
  const tmpQr = path.join(dir, `.qr-${h}-${stamp()}.png`);
  try {
    // width a hair over `side` so qrcode's floor() can't land one pixel short
    await QRCode.toFile(tmpQr, url, { type: "png", errorCorrectionLevel: level, margin: 2, width: side + 1e-6, color: { dark: ink, light: "#FFFFFF" } });
    const q = await imageSize(tmpQr);
    const graph = q.w === side && q.h === side
      ? `[0][1]overlay=${X}:${Y}`
      : `[1]scale=${side}:${side}:flags=neighbor[q];[0][q]overlay=${X}:${Y}`;
    await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-i", art, "-i", tmpQr, "-filter_complex", graph, "-frames:v", "1", "-q:v", "2", out]);
  } finally {
    await fs.promises.rm(tmpQr, { force: true });
  }
  return { asset: await registerAsset(slug, toRel(slug, out), { original: toRel(slug, art) }) };
}

/* POST /api/projects/:slug/clear-white { path }: a logo mark on a white box, with the box cleared (a PNG beside
   the original, which is kept). changed is false, and the asset is the file as it was, when there's no white
   background to clear. */
export async function clearWhite(slug: string, body: any): Promise<{ asset: AssetInfo; changed: boolean }> {
  const src = resolveInProject(slug, body?.path);
  if (!(await exists(src))) throw new HttpError(404, `No file “${body?.path}” in the project.`);
  const rel = toRel(slug, src);
  const same = async () => {
    const known = (await readJson<Record<string, AssetInfo>>(path.join(projectDir(slug), "assets.json"), {}))[rel];
    return { asset: known || await registerAsset(slug, rel), changed: false };
  };
  if (!canClearWhite(rel)) return same();
  const { w, h } = await imageSize(src);
  if (w * h > 36e6) return same();
  const tmp = `${src}.${stamp()}.rgba`;
  const out = path.join(path.dirname(src), `${baseName(src)}-clear.png`);
  try {
    await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-i", src, "-frames:v", "1", "-pix_fmt", "rgba", "-f", "rawvideo", tmp]);
    const px = await fs.promises.readFile(tmp);
    if (px.length !== w * h * 4 || !clearWhiteEdges(px, w, h).changed) return same();
    await fs.promises.writeFile(tmp, px);
    await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", `${w}x${h}`, "-i", tmp, "-frames:v", "1", out]);
    return { asset: await registerAsset(slug, toRel(slug, out), { original: rel }), changed: true };
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}
