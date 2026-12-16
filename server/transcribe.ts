/* Story transcripts on this machine: ffmpeg pulls 16 kHz mono audio, whisper.cpp writes timed segments as SRT.
   Audio never leaves the computer. Setup: brew install whisper.cpp, then npm run setup:transcribe. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Job, TranscribeReq, TranscribeResult } from "../shared/api.ts";
import { hasBinary, run, startJob } from "./pipeline.ts";
import { HttpError, resolveInProject } from "./projects.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const MODELS_DIR = path.join(ROOT, "models");
/* Best first. English campaigns prefer the English-only models; other languages need a multilingual one. */
const ENGLISH = ["small.en", "medium.en", "base.en", "small", "medium", "base", "tiny.en", "tiny"];
const OTHER = ["small", "medium", "base", "tiny"];

export function whisperModel(lang = "en"): string | null {
  const list = lang.toLowerCase().startsWith("en") ? ENGLISH : OTHER;
  for (const m of list) {
    const f = path.join(MODELS_DIR, `ggml-${m}.bin`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

let cli: Promise<boolean> | null = null;
export const hasWhisper = () => (cli ??= hasBinary("whisper-cli", ["--help"]));

const AUDIO = "Extract audio";
const SPEECH = "Transcribe speech";

export async function startTranscribeJob(slug: string, body: any): Promise<Job<TranscribeResult>> {
  const req = body as TranscribeReq;
  const src = resolveInProject(slug, req?.source);
  if (!fs.existsSync(src)) throw new HttpError(404, `No file “${req.source}” in the project.`);
  if (!(await hasWhisper())) throw new HttpError(409, "whisper.cpp isn't installed. Run: brew install whisper.cpp");
  const lang = typeof req.lang === "string" && /^[a-z]{2,3}(-[A-Za-z]+)?$/.test(req.lang) ? req.lang.slice(0, 2).toLowerCase() : "en";
  const model = whisperModel(lang);
  if (!model) throw new HttpError(409, lang === "en"
    ? "No speech model yet. Run: npm run setup:transcribe"
    : `Transcripts in “${lang}” need a multilingual model. Run: npm run setup:transcribe -- small`);
  const prompt = typeof req.prompt === "string" ? req.prompt.replace(/\s+/g, " ").trim().slice(0, 200) : "";

  return startJob<TranscribeResult>("transcribe", [AUDIO, SPEECH], async (ctx) => {
    const log = (l: string) => ctx.log(l);
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "instagive-tx-"));
    try {
      ctx.start(AUDIO);
      const wav = path.join(dir, "audio.wav");
      await run("ffmpeg", ["-y", "-hide_banner", "-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], { log, onStderrLine: log });
      ctx.done(AUDIO, "16 kHz mono");

      ctx.start(SPEECH, path.basename(model));
      const out = path.join(dir, "speech");
      const args = ["-m", model, "-f", wav, "-l", lang, "-osrt", "-of", out, "-pp", "-t", String(Math.max(2, Math.min(8, os.cpus().length - 2)))];
      if (prompt) args.push("--prompt", prompt);
      await run("whisper-cli", args, {
        onStderrLine: (l) => {
          const m = /progress\s*=\s*(\d+)%/.exec(l);
          if (m) ctx.progress(Number(m[1]) / 100);
          else if (/error|failed/i.test(l)) log(l);
        },
      });
      const srt = (await fs.promises.readFile(out + ".srt", "utf8")).trim();
      const cues = (srt.match(/-->/g) || []).length;
      ctx.done(SPEECH, cues ? `${cues} segments` : "No speech found");
      return { srt, model: path.basename(model, ".bin").replace(/^ggml-/, ""), lang };
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });
}
