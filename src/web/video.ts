/* Story video in the browser, with Mediabunny on the browser's own video codecs (WebCodecs): the same result the
   server gets from ffmpeg. A story becomes a 720×1280 H.264 MP4 that starts playing before it has finished
   loading, with AAC sound leveled to −16 LUFS, and a poster frame.

   What differs from the server: the picture is encoded by the browser's encoder to a bit rate, not by x264 to a
   quality level; and the sound is leveled with one gain and a limiter (shared/loudness.ts), where ffmpeg's
   loudnorm can also ride the level. A browser that can't decode the source or encode H.264 says so plainly. */
import {
  ALL_FORMATS, AudioSample, AudioSampleSink, BlobSource, BufferTarget, CanvasSink, Conversion, Input, Mp4OutputFormat, Output,
  QUALITY_HIGH, canEncodeAudio, canEncodeVideo, type ConversionAudioOptions, type InputAudioTrack, type InputVideoTrack,
} from "mediabunny";
import type { PosterReq, VideoReq, VideoResult } from "../../shared/api.ts";
import { HttpError, baseName, cleanRel } from "../../shared/files.ts";
import type { JobCtx } from "../../shared/jobs.ts";
import { Limiter, LoudnessMeter } from "../../shared/loudness.ts";
import type { AssetInfo, ProcessInfo, VideoProbe } from "../../shared/schema.ts";
import { canvasOf, ctx2d, release, toBlob } from "./media.ts";
import { inProject, writeAsset } from "./projects.ts";
import { vfs } from "./vfs.ts";

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmtS = (s: number) => `${r1(s)} s`;
const stamp = () => Date.now().toString(36);
const describe = (p: VideoProbe) =>
  `${p.codec || "?"} ${p.width}×${p.height} ${p.pixFmt || ""}, ${fmtS(p.duration)}${p.hasAudio ? `, audio ${p.audioCodec || "?"}` : ", no audio"}`.replace(/\s+,/g, ",");

const CODEC: Record<string, string> = { avc: "h264", hevc: "hevc", vp8: "vp8", vp9: "vp9", av1: "av1" };

/* The pixel format, where the codec's own description gives it away */
function pixFmtOf(codec: string | null, params: string | null): string {
  if (codec === "avc") {
    const profile = parseInt(/^avc[13]\.([0-9a-f]{2})/i.exec(params || "")?.[1] || "", 16);
    if ([66, 77, 88, 100].includes(profile)) return "yuv420p";
    if (profile === 110) return "yuv420p10le";
    if (profile === 122) return "yuv422p10le";
    if (profile === 244) return "yuv444p";
  }
  if (codec === "hevc") {
    const profile = Number(/^h(?:vc|ev)1\.[A-C]?(\d+)/i.exec(params || "")?.[1]);
    if (profile === 1) return "yuv420p";
    if (profile === 2) return "yuv420p10le";
  }
  return "";
}

interface Opened { input: Input; video: InputVideoTrack | null; audio: InputAudioTrack | null; probe: VideoProbe; rotation: number }

async function openVideo(blob: Blob): Promise<Opened> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new Error("This isn’t a video file the browser can read.");
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration().catch(() => 0);
    const probe: VideoProbe = {
      codec: video ? CODEC[video.codec || ""] || video.codec || "" : "",
      width: video?.displayWidth || 0, height: video?.displayHeight || 0,
      pixFmt: video ? pixFmtOf(video.codec, await video.getCodecParameterString().catch(() => null)) : "",
      duration: Math.round((duration || 0) * 1000) / 1000,
      hasAudio: !!audio,
      sizeBytes: blob.size,
    };
    if (audio?.codec) probe.audioCodec = audio.codec;
    return { input, video, audio, probe, rotation: video?.rotation || 0 };
  } catch (e) {
    input.dispose();
    throw e;
  }
}

export async function probeVideo(blob: Blob): Promise<{ probe: VideoProbe; rotation: number }> {
  const o = await openVideo(blob);
  try { return { probe: o.probe, rotation: o.rotation }; } finally { o.input.dispose(); }
}

/* One frame as a JPEG. Mediabunny decodes it; if this browser can't, a <video> element stands in. */
async function frame(blob: Blob, t: number, w?: number, h?: number): Promise<Blob> {
  try {
    const o = await openVideo(blob);
    try {
      if (!o.video) throw new Error("no video");
      const sink = new CanvasSink(o.video, w && h ? { width: w, height: h, fit: "cover" } : {});
      const got = (await sink.getCanvas(t)) || (await sink.getCanvas(await o.video.getFirstTimestamp()));
      if (!got) throw new Error("no frame");
      return await toBlob(got.canvas, "image/jpeg", 0.9);
    } finally {
      o.input.dispose();
    }
  } catch {
    const url = URL.createObjectURL(blob);
    const v = document.createElement("video");
    try {
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
      await new Promise<void>((resolve, reject) => {
        v.onloadeddata = () => resolve();
        v.onerror = () => reject(new Error(`No frame at ${t} s: this browser can’t play the video.`));
        setTimeout(() => reject(new Error(`No frame at ${t} s.`)), 15000);
      });
      if (t > 0) {
        await new Promise<void>((resolve) => { v.onseeked = () => resolve(); setTimeout(resolve, 5000); v.currentTime = Math.min(t, Math.max(0, (v.duration || t) - 0.05)); });
      }
      const W = w || v.videoWidth, H = h || v.videoHeight;
      if (!W || !H) throw new Error(`No frame at ${t} s.`);
      const c = canvasOf(W, H), g = ctx2d(c);
      const k = Math.max(W / v.videoWidth, H / v.videoHeight);
      g.drawImage(v, (W - v.videoWidth * k) / 2, (H - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
      const out = await toBlob(c, "image/jpeg", 0.9);
      release(c);
      return out;
    } finally {
      v.removeAttribute("src"); v.load();
      URL.revokeObjectURL(url);
    }
  }
}

/* True when the MP4's moov box comes before mdat, so it plays while it loads */
function isFaststart(buf: ArrayBuffer): boolean {
  const v = new DataView(buf);
  let pos = 0;
  while (pos + 8 <= v.byteLength) {
    let len = v.getUint32(pos);
    const type = String.fromCharCode(v.getUint8(pos + 4), v.getUint8(pos + 5), v.getUint8(pos + 6), v.getUint8(pos + 7));
    if (type === "moov") return true;
    if (type === "mdat") return false;
    if (len === 1) { if (pos + 16 > v.byteLength) return false; len = Number(v.getBigUint64(pos + 8)); }
    else if (len === 0) return false;
    if (len < 8) return false;
    pos += len;
  }
  return false;
}

function planes(s: AudioSample): Float32Array[] {
  const out: Float32Array[] = [];
  for (let c = 0; c < s.numberOfChannels; c++) {
    const buf = new Float32Array(s.numberOfFrames);
    s.copyTo(buf, { planeIndex: c, format: "f32-planar" });
    out.push(buf);
  }
  return out;
}

export const V_PROBE = "Probe source";
export const V_MEASURE = "Measure loudness";
export const V_ENC = "Re-encode to 720×1280 H.264";
export const V_NORM = "Normalize to −16 LUFS";
export const V_POSTER = "Extract poster";
export const V_VERIFY = "Verify";
export const VIDEO_STEPS = [V_PROBE, V_MEASURE, V_ENC, V_NORM, V_POSTER, V_VERIFY];

const TARGET = -16, CEILING_DB = -1.5;
const OTHER_BROWSER = "Open the builder in a current Chrome, Edge or Safari, or supply an MP4 that is already 720×1280 H.264.";

export async function processVideo(slug: string, req: VideoReq, ctx: JobCtx): Promise<VideoResult> {
  if (!req || typeof req.storyId !== "string" || !req.storyId) throw new HttpError(400, "storyId is required.");
  const src = cleanRel(req.source);
  const blob = await vfs.blob(inProject(slug, src));
  if (!blob) throw new HttpError(404, `No file “${src}” in the project.`);
  const startAt = Math.max(0, Number(req.startAt) || 0);
  const notes: string[] = [];

  /* 1. probe */
  ctx.start(V_PROBE);
  const o = await openVideo(blob);
  try {
    const sp = o.probe;
    if (!o.video || !sp.codec || !sp.width) throw new Error("The source has no video stream.");
    if (startAt >= sp.duration - 0.5) throw new Error(`Start time ${startAt} s is past the end of the ${fmtS(sp.duration)} source.`);
    ctx.done(V_PROBE, describe(sp) + (o.rotation ? `, rotated ${o.rotation}°` : ""));

    const reasons: string[] = [];
    if (sp.codec !== "h264") reasons.push(`codec is ${sp.codec}`);
    if (sp.width !== 720 || sp.height !== 1280) reasons.push(`size is ${sp.width}×${sp.height}`);
    if (sp.pixFmt && sp.pixFmt !== "yuv420p") reasons.push(`pixel format is ${sp.pixFmt}`);
    if (o.rotation) reasons.push(`rotated ${o.rotation}°`);
    if (startAt > 0) reasons.push(`trimming from ${fmtS(startAt)}`);
    const reencode = reasons.length > 0;
    if (reencode) {
      if (typeof VideoEncoder === "undefined" || !(await o.video.canDecode().catch(() => false)))
        throw new Error(`This browser can’t decode the ${sp.codec} video in this file, so it can’t be converted here. ${OTHER_BROWSER}`);
      if (!(await canEncodeVideo("avc", { width: 720, height: 1280 }).catch(() => false)))
        throw new Error(`This browser can’t encode H.264 video, so the story can’t be converted here. ${OTHER_BROWSER}`);
    }

    /* 2. loudness: measure first, so the one conversion pass can apply it */
    let loudness: ProcessInfo["loudness"] = null;
    let level: { gain: number; inputI: number; inputTP: number } | null = null;
    const audio = o.audio;
    const length = Math.max(0.1, sp.duration - startAt);
    let audioOpts: ConversionAudioOptions = {};
    if (!audio) {
      ctx.skip(V_MEASURE, "No audio stream");
      ctx.skip(V_NORM, "No audio stream");
      notes.push("No audio track.");
    } else {
      const decodes = typeof AudioDecoder !== "undefined" && (await audio.canDecode().catch(() => false));
      const encodes = decodes && (await canEncodeAudio("aac", { numberOfChannels: Math.min(2, audio.numberOfChannels), sampleRate: 48000 }).catch(() => false));
      if (!encodes) {
        const why = decodes ? "This browser can’t encode AAC sound" : `This browser can’t decode the ${audio.codec || "source"} sound`;
        ctx.skip(V_MEASURE, why);
        ctx.skip(V_NORM, `${why}: left at its own level`);
        notes.push(`${why}, so the loudness was left alone. Chrome and Edge can level it.`);
      } else {
        ctx.start(V_MEASURE);
        let meter: LoudnessMeter | null = null;
        for await (const s of new AudioSampleSink(audio).samples(startAt)) {
          try {
            meter ??= new LoudnessMeter(s.sampleRate);
            meter.push(planes(s));
            ctx.progress((s.timestamp - startAt) / length);
          } finally { s.close(); }
        }
        const inputI = meter ? meter.integrated() : -Infinity, inputTP = meter ? meter.peakDb() : -Infinity;
        ctx.done(V_MEASURE, Number.isFinite(inputI) ? `${r1(inputI)} LUFS, peak ${r1(inputTP)} dBFS` : "Silent");
        ctx.log(`Measured: I ${r2(inputI)} LUFS, sample peak ${r2(inputTP)} dBFS`);
        audioOpts = { codec: "aac", bitrate: 160_000, sampleRate: 48000, numberOfChannels: Math.min(2, audio.numberOfChannels) };
        if (!Number.isFinite(inputI) || inputI < -70) {
          ctx.skip(V_NORM, "Silent audio track: left as is");
          notes.push("The audio track is silent; loudness was left alone.");
          loudness = { inputI: Number.isFinite(inputI) ? r2(inputI) : -70, inputTP: Number.isFinite(inputTP) ? r2(inputTP) : -70 };
        } else {
          level = { gain: TARGET - inputI, inputI, inputTP };
        }
      }
    }

    /* 3. one pass: picture to 720×1280 H.264 (or copied as it is), sound leveled */
    const out = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
    let limiter: Limiter | null = null, after: LoudnessMeter | null = null;
    if (level) {
      const lv = level;
      audioOpts.forceTranscode = true;
      audioOpts.process = (s) => {
        const ch = planes(s), n = s.numberOfFrames;
        limiter ??= new Limiter(s.sampleRate, Math.pow(10, lv.gain / 20), Math.pow(10, CEILING_DB / 20));
        after ??= new LoudnessMeter(s.sampleRate);
        limiter.run(ch);
        after.push(ch);
        const data = new Float32Array(n * ch.length);
        ch.forEach((p, c) => data.set(p, c * n));
        return new AudioSample({ data, format: "f32-planar", numberOfChannels: ch.length, sampleRate: s.sampleRate, timestamp: s.timestamp });
      };
    }
    const conversion = await Conversion.init({
      input: o.input, output: out, tracks: "primary",
      video: { width: 720, height: 1280, fit: "cover", codec: "avc", bitrate: QUALITY_HIGH, forceTranscode: reencode, allowRotationMetadata: false },
      audio: audioOpts,
      trim: startAt > 0 ? { start: startAt } : undefined,
      showWarnings: false,
    });
    const lostVideo = conversion.discardedTracks.find((d) => d.track.isVideoTrack());
    if (!conversion.isValid || lostVideo)
      throw new Error(`This browser can’t convert this video (${(lostVideo?.reason || conversion.discardedTracks[0]?.reason || "nothing to write").replace(/_/g, " ")}). ${OTHER_BROWSER}`);
    const lostAudio = !!audio && conversion.discardedTracks.some((d) => d.track.isAudioTrack());
    if (lostAudio) { notes.push(`The ${audio!.codec || "audio"} sound couldn’t be carried into the MP4 by this browser, so the story has no sound.`); level = null; }

    const step = reencode ? V_ENC : level ? V_NORM : V_ENC;
    if (reencode) ctx.start(V_ENC, reasons.join(", "));
    else { ctx.skip(V_ENC, "Already 720×1280 H.264 yuv420p"); if (level) ctx.start(V_NORM); }
    conversion.onProgress = (p) => ctx.progress(p);
    await conversion.execute();
    const buffer = out.target.buffer;
    if (!buffer) throw new Error("The browser wrote no video.");
    const mp4 = new Blob([buffer], { type: "video/mp4" });
    const done = await openVideo(mp4);
    const outProbe = done.probe;
    done.input.dispose();
    if (!outProbe.pixFmt && outProbe.codec === "h264") outProbe.pixFmt = "yuv420p";

    if (reencode) {
      notes.push(`Re-encoded ${sp.codec} ${sp.width}×${sp.height} to 720×1280 H.264 in the browser: ${reasons.join(", ")}.`);
      if (Math.abs(sp.width / sp.height / (9 / 16) - 1) > 0.02) notes.push(`The source is ${sp.width}×${sp.height}, not 9:16, so it was center-cropped.`);
      if (startAt > 0) notes.push(`Trimmed the first ${fmtS(startAt)}.`);
      ctx.done(V_ENC, `${reasons.join(", ")} → ${fmtS(outProbe.duration)}`);
    } else {
      notes.push("Copied the H.264 stream untouched.");
    }
    if (level) {
      const lim = limiter as Limiter | null, m = after as LoudnessMeter | null;
      const outputI = m ? m.integrated() : NaN, outputTP = m ? m.peakDb() : NaN;
      const held = !!lim && lim.reduced < 0.99;
      loudness = { inputI: r2(level.inputI), inputTP: r2(level.inputTP), outputI: r2(outputI), outputTP: r2(outputTP) };
      notes.push(`Loudness ${r1(level.inputI)} → ${r1(outputI)} LUFS, peak ${r1(outputTP)} dBFS (${level.gain >= 0 ? "+" : "−"}${r1(Math.abs(level.gain))} dB${held ? ", limiter at −1.5 dBFS" : ""}).`);
      if (step !== V_NORM) ctx.start(V_NORM);
      ctx.done(V_NORM, `${r1(level.inputI)} → ${r1(outputI)} LUFS, peak ${r1(outputTP)} dBFS${held ? " (limited)" : ""}`);
    }

    /* 4. poster */
    ctx.start(V_POSTER);
    const t = outProbe.duration > 1.5 ? 1.5 : 0;
    const poster = await frame(mp4, t, 720, 1280);
    ctx.done(V_POSTER, `Frame at ${t} s`);

    /* 5. verify */
    ctx.start(V_VERIFY);
    const problems: string[] = [];
    if (outProbe.codec !== "h264") problems.push(`codec ${outProbe.codec}`);
    if (outProbe.pixFmt !== "yuv420p") problems.push(`pixel format ${outProbe.pixFmt || "unknown"}`);
    if (outProbe.width !== 720 || outProbe.height !== 1280) problems.push(`size ${outProbe.width}×${outProbe.height}`);
    if (outProbe.hasAudio && outProbe.audioCodec !== "aac") problems.push(`audio ${outProbe.audioCodec}`);
    if (!isFaststart(buffer)) problems.push("moov box after mdat (no fast start)");
    if (problems.length) throw new Error(`The output doesn't meet the spec: ${problems.join(", ")}.`);
    ctx.done(V_VERIFY, `${describe(outProbe)}, faststart`);

    const base = `${baseName(src)}-${stamp()}`;
    const rel = `assets/videos/${base}.mp4`, posterRel = `assets/videos/${base}.jpg`;
    await writeAsset(slug, rel, mp4, { original: src });
    await writeAsset(slug, posterRel, poster, { original: src });
    return {
      storyId: req.storyId, video: rel, poster: posterRel, dur: Math.round(outProbe.duration * 1000),
      processing: { at: new Date().toISOString(), output: outProbe, reencoded: reencode, trimmedFrom: startAt, loudness, notes },
      sourceProbe: sp,
    };
  } finally {
    o.input.dispose();
  }
}

/* One frame at t seconds */
export async function makePoster(slug: string, req: PosterReq): Promise<{ asset: AssetInfo }> {
  const video = cleanRel(req?.video);
  const blob = await vfs.blob(inProject(slug, video));
  if (!blob) throw new HttpError(404, `No file “${video}” in the project.`);
  const { probe } = await probeVideo(blob);
  let t = Math.max(0, Number(req.t) || 0);
  if (probe.duration && t > probe.duration - 0.05) t = Math.max(0, probe.duration - 0.1);
  t = Math.round(t * 100) / 100;
  const jpeg = await frame(blob, t);
  return { asset: await writeAsset(slug, `assets/videos/${baseName(video)}-poster-${t}.jpg`, jpeg, { original: video }) };
}
