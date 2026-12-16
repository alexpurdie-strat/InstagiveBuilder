/* What goes into the exported page: the config written into a script element, the QR code as vectors, and the
   level the browser version sets a story's sound to. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LoudnessMeter, gainToTarget } from "../shared/loudness.ts";
import { qrSquareSvg } from "../shared/qrsvg.ts";
import { safeJson } from "../shared/render.ts";
import { sanitizeRich, slugify, starsToEm } from "../shared/rich.ts";

test("config JSON can't close its script element or break a line", () => {
  const v = { a: "</script><script>alert(1)</script>", b: "line break s" };
  const out = safeJson(v);
  assert.ok(!out.includes("<") && !out.includes(" ") && !out.includes(" "));
  assert.deepEqual(JSON.parse(out), v);
});

test("rich text keeps emphasis and drops everything else", () => {
  assert.equal(starsToEm("a *very hard* winter"), "a <em>very hard</em> winter");
  const clean = sanitizeRich('Give <em>today</em><img src=x onerror="alert(1)"><script>x()</script>');
  assert.ok(clean.includes("<em>today</em>"));
  assert.ok(!/<img|<script/i.test(clean), clean); // other markup is shown as text, not run
  assert.equal(slugify("Hollowbrook Year-End 2026!"), "hollowbrook-year-end-2026");
});

test("a QR code is drawn as squares on a quiet zone", () => {
  /* a 3 by 3 symbol with its diagonal dark */
  const qr = { modules: { size: 3, get: (r: number, c: number) => (r === c ? 1 : 0) } };
  const svg = qrSquareSvg(qr, "#145A55", 4, 110);
  assert.match(svg, /<svg[^>]+viewBox="0 0 11 11"/);
  assert.ok(svg.includes('<path fill="#145A55" d="M4 4h1v1h-1zM5 5h1v1h-1zM6 6h1v1h-1z"/>'), svg);
  assert.ok(!/<script|href=/i.test(svg));
});

/* seconds of a sine tone at a level, in one channel */
function tone(db: number, hz = 997, secs = 3, rate = 48000) {
  const a = Math.pow(10, db / 20), x = new Float32Array(secs * rate);
  for (let i = 0; i < x.length; i++) x[i] = a * Math.sin((2 * Math.PI * hz * i) / rate);
  return x;
}

test("loudness: the standard's reference tones read where the standard says", () => {
  /* ITU-R BS.1770: a 997 Hz sine at -20 dBFS in both channels is -20 LUFS; in one channel it's 3 lower */
  const stereo = new LoudnessMeter(48000), x = tone(-20);
  for (let i = 0; i < x.length; i += 4096) stereo.push([x.subarray(i, i + 4096), x.subarray(i, i + 4096)]);
  assert.ok(Math.abs(stereo.integrated() - -20) < 0.15, `stereo: ${stereo.integrated().toFixed(2)} LUFS`);
  assert.ok(Math.abs(stereo.peakDb() - -20) < 0.05);
  const mono = new LoudnessMeter(44100), y = tone(-20, 997, 3, 44100);
  mono.push([y]);
  assert.ok(Math.abs(mono.integrated() - -23.01) < 0.15, `mono at 44.1 kHz: ${mono.integrated().toFixed(2)} LUFS`);
  assert.equal(new LoudnessMeter(48000).integrated(), -Infinity, "nothing measured");
});

test("loudness: the gain reaches the target unless a peak would clip first", () => {
  assert.equal(gainToTarget(-32, -20), 16);
  assert.equal(gainToTarget(-32, -14), 12.5, "held to 1.5 dB under full scale");
  assert.equal(gainToTarget(-10, -1), -6);
});
