/* A logo mark on a white box: clear the box. The mark sits over video in the story header, where a white
   background shows as a slab. Only white that reaches the edge of the picture is cleared, so white inside the
   mark (a letter, a highlight) stays. The pixels along the cut are un-mixed from white, so no pale fringe is left.

   Works on RGBA pixels in place. The server gets them from ffmpeg and the browser version from a canvas. */

const WHITE = 232; // every channel at or above this is paper, allowing for JPEG noise

export function clearWhiteEdges(px: Uint8Array | Uint8ClampedArray, w: number, h: number): { changed: boolean; cleared: number } {
  const N = w * h;
  const none = { changed: false, cleared: 0 };
  if (!N || px.length < N * 4) return none;
  const white = (i: number) => px[i * 4 + 3] > 250 && px[i * 4] >= WHITE && px[i * 4 + 1] >= WHITE && px[i * 4 + 2] >= WHITE;

  /* already cut out: leave a picture alone when its edge is clear or isn't white */
  let edge = 0, edgeWhite = 0, edgeClear = 0;
  const look = (i: number) => { edge++; if (px[i * 4 + 3] < 128) edgeClear++; else if (white(i)) edgeWhite++; };
  for (let x = 0; x < w; x++) { look(x); if (h > 1) look((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { look(y * w); if (w > 1) look(y * w + w - 1); }
  if (edgeClear > edge * 0.1 || edgeWhite < edge * 0.6) return none;

  /* white that touches the edge */
  const bg = new Uint8Array(N);
  const stack = new Int32Array(N);
  let sp = 0;
  const seed = (i: number) => { if (!bg[i] && white(i)) { bg[i] = 1; stack[sp++] = i; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  let cleared = 0;
  while (sp) {
    const i = stack[--sp], x = i % w;
    cleared++;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < N - w) seed(i + w);
  }
  if (cleared < N * 0.02 || cleared > N * 0.995) return none; // nothing to clear, or nothing would be left

  /* The rim: the two pixels of the mark next to the cleared white are part mark, part white. Read the mark's own
     color from just behind each one, work out how much of the pixel is mark, and keep only that. A pixel that is
     already the mark's full color is left alone, so a pale mark keeps a solid edge. */
  const rim = new Uint8Array(N);
  const dir = new Int32Array(N);
  let ring: number[] = [];
  for (let i = 0; i < N; i++) if (bg[i]) ring.push(i);
  const edgePx: number[] = [];
  for (let pass = 1; pass <= 2; pass++) {
    const next: number[] = [];
    for (const i of ring) {
      const x = i % w;
      for (const d of [x > 0 ? -1 : 0, x < w - 1 ? 1 : 0, i >= w ? -w : 0, i < N - w ? w : 0]) {
        const j = i + d;
        if (!d || bg[j] || rim[j]) continue;
        rim[j] = pass; dir[j] = d; next.push(j); edgePx.push(j);
      }
    }
    ring = next;
  }
  const out = new Uint8ClampedArray(edgePx.length * 4);
  edgePx.forEach((i, n) => {
    const o = i * 4, d = dir[i];
    out[n * 4] = px[o]; out[n * 4 + 1] = px[o + 1]; out[n * 4 + 2] = px[o + 2]; out[n * 4 + 3] = px[o + 3];
    /* the first pixel behind this one that is neither white nor rim */
    let f = -1;
    for (let step = 1, k = i; step <= 3; step++) {
      const kx = k % w;
      if ((d === -1 && kx === 0) || (d === 1 && kx === w - 1) || (d === -w && k < w) || (d === w && k >= N - w)) break;
      k += d;
      if (bg[k]) break;
      if (!rim[k]) { f = k; break; }
    }
    if (f < 0) return; // a hairline: no solid color behind it to compare with
    const fr = px[f * 4], fg = px[f * 4 + 1], fb = px[f * 4 + 2];
    /* the channel where the mark is furthest from white says the most */
    const ch = fr <= fg && fr <= fb ? 0 : fg <= fb ? 1 : 2;
    const span = 255 - px[f * 4 + ch];
    if (span < 24) return; // the mark is nearly white here: nothing to tell apart
    const a = Math.max(0, Math.min(1, (255 - px[o + ch]) / span));
    if (a >= 0.95) return;
    out[n * 4] = fr; out[n * 4 + 1] = fg; out[n * 4 + 2] = fb; out[n * 4 + 3] = a < 0.04 ? 0 : Math.round(px[o + 3] * a);
  });
  for (let i = 0; i < N; i++) if (bg[i]) px[i * 4 + 3] = 0;
  edgePx.forEach((i, n) => { px[i * 4] = out[n * 4]; px[i * 4 + 1] = out[n * 4 + 1]; px[i * 4 + 2] = out[n * 4 + 2]; px[i * 4 + 3] = out[n * 4 + 3]; });
  return { changed: true, cleared };
}

/* Files this applies to: pictures made of pixels. An SVG is left as drawn. */
export const canClearWhite = (path: string | null | undefined) => !!path && /\.(png|jpe?g|webp)$/i.test(path) && !/-clear\.png$/i.test(path);
