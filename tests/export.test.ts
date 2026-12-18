/* What goes into the exported page: the config written into a script element, the QR code as vectors, and the
   level the browser version sets a story's sound to. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fontFromName, fontSet, readFont } from "../shared/fontfile.ts";
import { TYPE_KINDS, faceHref, fontsHref, kindFonts, ownFacesCss, ownFonts, samplesHref, typeKind } from "../shared/fonts.ts";
import { LoudnessMeter, gainToTarget } from "../shared/loudness.ts";
import { qrSquareSvg } from "../shared/qrsvg.ts";
import { collectAssetPaths } from "../shared/files.ts";
import { renderPageFrom, safeJson } from "../shared/render.ts";
import { sanitizeRich, slugify, starsToEm } from "../shared/rich.ts";
import { CORNERS, blankConfig, cornersOf, normalizeConfig } from "../shared/schema.ts";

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

test("typefaces: four kinds, and the font links made from a choice", () => {
  assert.deepEqual(TYPE_KINDS.map((k) => k.id), ["sans", "serif", "bold", "script"]);
  const c = blankConfig();
  assert.equal(typeKind(c.brand.fonts)?.id, "sans", "a new campaign is the sans serif kind");
  for (const k of TYPE_KINDS) assert.equal(typeKind({ ...c.brand.fonts, ...kindFonts(k) })?.id, k.id);
  assert.equal(typeKind({ ...c.brand.fonts, ...ownFonts("Lora") }), null);
  /* a campaign saved before the headline face existed still loads, as the kind it was */
  const old = normalizeConfig({ brand: { fonts: { body: "Inter", mailerTitle: "Inter", handwriting: "Caveat" } } } as never);
  assert.deepEqual([old.brand.fonts.head, old.brand.fonts.headWeight, old.brand.fonts.files], ["", 300, []]);

  const families = (cfg: typeof c) => new URL(fontsHref(cfg)).searchParams.getAll("family");
  Object.assign(c.brand.fonts, kindFonts(TYPE_KINDS[3]));
  assert.deepEqual(families(c), ["Inter:wght@300;400;700", "Caveat:wght@600;700"], "script: the headline face rides with the scan note's");
  Object.assign(c.brand.fonts, kindFonts(TYPE_KINDS[2]));
  assert.ok(families(c).includes("Inter:wght@300;400;700;800"), "bold: one more weight of the same face");

  /* the client's own files: Google isn't asked for that family, and the files travel with the export */
  Object.assign(c.brand.fonts, ownFonts("Client Sans", [{ path: "assets/fonts/ClientSans-Regular.woff2", weight: "400" }, { path: "assets/fonts/ClientSans-Bold.ttf", weight: "700" }]));
  assert.deepEqual(families(c), ["Caveat:wght@600"]);
  c.mailer.enabled = false;
  assert.equal(fontsHref(c), "", "nothing left to ask Google for");
  assert.ok(!renderPageFrom({ css: "", js: "" }, c, { assetBase: "", runtimeBase: "runtime/", preview: false }).includes("fonts.googleapis.com"));
  const css = ownFacesCss(c.brand.fonts, (p) => "/files/x/" + p);
  assert.match(css, /font-family:"Client Sans";src:url\("\/files\/x\/assets\/fonts\/ClientSans-Bold\.ttf"\) format\("truetype"\);font-weight:700/);
  assert.ok(collectAssetPaths(c).includes("assets/fonts/ClientSans-Regular.woff2"));

  const samples = new URL(samplesHref([{ name: "Inter", weight: 400 }, { name: "Inter", weight: 800 }, { name: "Caveat", weight: 700 }]));
  assert.deepEqual(samples.searchParams.getAll("family"), ["Inter:wght@400;800", "Caveat:wght@700"]);
  assert.equal(samples.searchParams.get("text"), "Ag");
  assert.equal(new URL(faceHref("DM Sans")).searchParams.get("family"), "DM Sans:wght@300;400;700");
});

/* a TrueType file with just the tables the reader looks at */
function tinyFont(family: string, weight: number, italic = false, range?: [number, number]): ArrayBuffer {
  const os2 = new Uint8Array(78); new DataView(os2.buffer).setUint16(4, weight); new DataView(os2.buffer).setUint16(62, italic ? 1 : 0);
  const str = new Uint8Array(family.length * 2); [...family].forEach((ch, i) => new DataView(str.buffer).setUint16(i * 2, ch.charCodeAt(0)));
  const name = new Uint8Array(18 + str.length), nv = new DataView(name.buffer);
  nv.setUint16(2, 1); nv.setUint16(4, 18); nv.setUint16(6, 3); nv.setUint16(8, 1); nv.setUint16(10, 0x409); nv.setUint16(12, 1); nv.setUint16(14, str.length); nv.setUint16(16, 0);
  name.set(str, 18);
  const tables: [string, Uint8Array][] = [["OS/2", os2], ["name", name]];
  if (range) {
    const fvar = new Uint8Array(36), fv = new DataView(fvar.buffer);
    fv.setUint16(0, 1); fv.setUint16(4, 16); fv.setUint16(8, 1); fv.setUint16(10, 20);
    fv.setUint32(16, 0x77676874); fv.setInt32(20, range[0] * 65536); fv.setInt32(24, 400 * 65536); fv.setInt32(28, range[1] * 65536);
    tables.push(["fvar", fvar]);
  }
  const out = new Uint8Array(12 + tables.length * 16 + tables.reduce((n, [, t]) => n + t.length, 0)), v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000); v.setUint16(4, tables.length);
  let at = 12 + tables.length * 16;
  tables.forEach(([tag, t], i) => {
    [...tag].forEach((ch, k) => out[12 + i * 16 + k] = ch.charCodeAt(0));
    v.setUint32(12 + i * 16 + 8, at); v.setUint32(12 + i * 16 + 12, t.length);
    out.set(t, at); at += t.length;
  });
  return out.buffer;
}

test("font files: family and weight from the file's tables, or from its name when it's packed", () => {
  assert.deepEqual(readFont("whatever.ttf", tinyFont("Client Sans", 700)), { family: "Client Sans", weight: "700", italic: false });
  assert.deepEqual(readFont("x.otf", tinyFont("Client Sans", 400, true)), { family: "Client Sans", weight: "400", italic: true });
  assert.equal(readFont("x.ttf", tinyFont("Client Sans", 400, false, [100, 900])).weight, "100 900");
  /* a WOFF2 can't be read here: the name says */
  const packed = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
  assert.deepEqual(readFont("ClientSans-SemiBold.woff2", packed), { family: "Client Sans", weight: "600", italic: false });
  assert.deepEqual(fontFromName("Client_Sans-ExtraLightItalic.woff"), { family: "Client Sans", weight: "200", italic: true });
  assert.equal(fontFromName("ClientSans[wght].woff2").weight, "100 900");
  assert.equal(fontFromName("SourceSans3-Regular.woff2").family, "Source Sans 3");
  assert.equal(readFont("broken.ttf", new Uint8Array([0, 1, 0, 0, 0, 9]).buffer).weight, "400");

  const set = fontSet([
    { ...readFont("a.ttf", tinyFont("Client Sans", 700)), path: "assets/fonts/a.ttf" },
    { ...readFont("b.ttf", tinyFont("Client Sans", 400)), path: "assets/fonts/b.ttf" },
    { ...readFont("c.ttf", tinyFont("Client Sans", 400, true)), path: "assets/fonts/c.ttf" },
  ]);
  assert.deepEqual(set, { family: "Client Sans", files: [{ path: "assets/fonts/b.ttf", weight: "400" }, { path: "assets/fonts/a.ttf", weight: "700" }] });
  assert.equal(fontSet([]), null);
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

test("the Give button's arrow and the corners of the page's buttons", () => {
  const c = blankConfig();
  assert.deepEqual([c.cta.arrow, c.cta.corners], [true, "sharp"], "a new campaign: the arrow on, sharp corners");
  /* a campaign saved before these existed keeps its arrow and gets sharp corners */
  const old = normalizeConfig({ cta: { title: "Give now", subtitle: "" } } as never);
  assert.deepEqual([old.cta.title, old.cta.arrow, old.cta.corners], ["Give now", true, "sharp"]);
  const set = normalizeConfig({ cta: { arrow: false, corners: "rounded" } } as never);
  assert.deepEqual([set.cta.arrow, set.cta.corners], [false, "rounded"]);
  assert.deepEqual(CORNERS.map((k) => [k.id, k.r]), [["sharp", 4], ["soft", 12], ["rounded", 999]]);
  assert.equal(cornersOf({ ...c, cta: { ...c.cta, corners: "pill" as never } }).id, "sharp", "a value it doesn't know is sharp");

  /* the donor page's stylesheet carries the same radii, and its script reads both settings */
  const css = readFileSync(new URL("../runtime/instagive.css", import.meta.url), "utf8");
  const rule = (k: (typeof CORNERS)[number]) => `:root${k.id === "sharp" ? "" : `[data-corners="${k.id}"]`}{--r-btn:${k.r}px;--r-in:${k.inner}px}`;
  for (const k of CORNERS) assert.ok(css.includes(rule(k)), rule(k));
  const js = readFileSync(new URL("../runtime/instagive.js", import.meta.url), "utf8");
  assert.ok(js.includes("C.cta.arrow === false") && js.includes('"data-corners"'));
});
