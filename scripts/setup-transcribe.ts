/* Sets up local speech-to-text for story transcripts: checks for whisper.cpp and downloads a Whisper model into
   models/, verified against the SHA-256 Hugging Face publishes for it. Audio never leaves this machine.

   npm run setup:transcribe            small.en (466 MB): English, the default
   npm run setup:transcribe -- base.en (142 MB): faster, a little less accurate
   npm run setup:transcribe -- small   (466 MB): multilingual, for campaigns in other languages */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const MODELS = ["tiny.en", "base.en", "small.en", "medium.en", "tiny", "base", "small", "medium"];
const model = process.argv[2] || "small.en";
if (!MODELS.includes(model)) {
  console.error(`Unknown model “${model}”. Pick one of: ${MODELS.join(", ")}.`);
  process.exit(1);
}
const ROOT = path.resolve(import.meta.dirname, "..");
const dir = path.join(ROOT, "models");
const file = `ggml-${model}.bin`;
const dest = path.join(dir, file);
const REPO = "https://huggingface.co/ggerganov/whisper.cpp";

const cli = spawnSync("whisper-cli", ["--help"], { env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` } });
if (cli.error) {
  console.error("whisper-cli isn't installed. Run: brew install whisper.cpp");
  process.exit(1);
}
console.log("whisper-cli: found");

const tree = await fetch(`https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main`).then((r) => r.json()) as any[];
const entry = tree.find((x) => x.path === file);
const sha = entry?.lfs?.oid as string | undefined;
const size = entry?.lfs?.size ?? entry?.size;
if (!sha) { console.error(`Hugging Face doesn't list ${file}.`); process.exit(1); }

const hashOf = async (f: string) => {
  const h = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(f), h);
  return h.digest("hex");
};

fs.mkdirSync(dir, { recursive: true });
if (fs.existsSync(dest) && (await hashOf(dest)) === sha) {
  console.log(`${file}: already downloaded and verified`);
  process.exit(0);
}

console.log(`Downloading ${file} (${Math.round(size / 1e6)} MB)…`);
const tmp = dest + ".part";
const res = await fetch(`${REPO}/resolve/main/${file}`);
if (!res.ok || !res.body) { console.error(`Download failed: HTTP ${res.status}`); process.exit(1); }
let got = 0, last = 0;
const counter = new TransformStream<Uint8Array, Uint8Array>({
  transform(chunk, ctl) {
    got += chunk.byteLength;
    const pct = Math.floor((got / size) * 100);
    if (pct >= last + 10) { last = pct - (pct % 10); process.stdout.write(`  ${last}%\n`); }
    ctl.enqueue(chunk);
  },
});
await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as any), fs.createWriteStream(tmp));
const actual = await hashOf(tmp);
if (actual !== sha) {
  fs.rmSync(tmp, { force: true });
  console.error(`Checksum mismatch for ${file}: expected ${sha}, got ${actual}. The file was removed.`);
  process.exit(1);
}
fs.renameSync(tmp, dest);
console.log(`${file}: downloaded and verified (sha256 ${sha.slice(0, 12)}…)`);
