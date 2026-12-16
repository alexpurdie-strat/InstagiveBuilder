/* Programme loudness, as ITU-R BS.1770 defines it (the LUFS figure broadcasters and ffmpeg's loudnorm use): the
   signal is K-weighted, measured in overlapping 400 ms blocks, and the quiet blocks are gated out. The browser
   version measures a story's audio with this and then turns it up or down to the target; the server leaves the
   same job to ffmpeg. Feed it audio a chunk at a time, one Float32Array per channel. */

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/* The two K-weighting filters for a sample rate (the standard gives them at 48 kHz; these are the same curves) */
function kWeighting(fs: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533, Q = 0.7071752369554196;
  const G = 3.999843853973347;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0, b1: (2 * (K * K - Vh)) / a0, b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0,
  };
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const highpass: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [shelf, highpass];
}

export class LoudnessMeter {
  private f: [Biquad, Biquad];
  private state: Float64Array[] = []; // per channel: x1 x2 y1 y2 for each of the two filters
  private hop: number;                // 100 ms
  private acc = 0;                    // squared, weighted samples in the hop being filled (all channels)
  private filled = 0;
  private hops: number[] = [];        // energy of each finished 100 ms hop
  peak = 0;                           // largest sample seen, before weighting
  frames = 0;

  constructor(sampleRate: number) {
    this.f = kWeighting(sampleRate);
    this.hop = Math.round(sampleRate / 10);
  }

  push(channels: Float32Array[]) {
    const n = channels[0]?.length || 0;
    while (this.state.length < channels.length) this.state.push(new Float64Array(8));
    const [s, h] = this.f;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let c = 0; c < channels.length; c++) {
        const x = channels[c][i], st = this.state[c];
        const ax = x < 0 ? -x : x;
        if (ax > this.peak) this.peak = ax;
        const y = s.b0 * x + s.b1 * st[0] + s.b2 * st[1] - s.a1 * st[2] - s.a2 * st[3];
        st[1] = st[0]; st[0] = x; st[3] = st[2]; st[2] = y;
        const z = h.b0 * y + h.b1 * st[4] + h.b2 * st[5] - h.a1 * st[6] - h.a2 * st[7];
        st[5] = st[4]; st[4] = y; st[7] = st[6]; st[6] = z;
        sum += z * z;
      }
      this.acc += sum;
      if (++this.filled === this.hop) { this.hops.push(this.acc / this.hop); this.acc = 0; this.filled = 0; }
    }
    this.frames += n;
  }

  /* Integrated loudness in LUFS: -Infinity for silence or for audio shorter than one 400 ms block */
  integrated(): number {
    const blocks: number[] = [];
    for (let i = 0; i + 4 <= this.hops.length; i++) blocks.push((this.hops[i] + this.hops[i + 1] + this.hops[i + 2] + this.hops[i + 3]) / 4);
    const lufs = (e: number) => -0.691 + 10 * Math.log10(e);
    const loud = blocks.filter((e) => e > 0 && lufs(e) > -70);
    if (!loud.length) return -Infinity;
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const gate = lufs(mean(loud)) - 10;
    const kept = loud.filter((e) => lufs(e) > gate);
    return kept.length ? lufs(mean(kept)) : -Infinity;
  }

  /* The largest sample, in dBFS: a stand-in for true peak, which reads a little higher */
  peakDb(): number { return this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity; }
}

/* How far to turn audio up or down to reach the target, without the loudest sample passing the ceiling */
export function gainToTarget(measured: number, peakDb: number, target = -16, ceiling = -1.5): number {
  if (!Number.isFinite(measured)) return 0;
  const want = target - measured;
  return Number.isFinite(peakDb) ? Math.min(want, ceiling - peakDb) : want;
}

/* Gain with a ceiling: turns audio up by a fixed amount and holds the loudest moments under the ceiling, so speech
   recorded with a few sharp peaks can still reach the target. It looks a few milliseconds ahead, so the turn-down
   is already in place when a peak arrives (no clipping, no click), and lets go slowly. The audio comes out that
   few milliseconds late. Feed it a chunk at a time; it works in place. */
export class Limiter {
  private look: number;          // frames of look-ahead (and of delay)
  private win: number;           // look + 1
  private delay: Float32Array[] = [];
  private at = 0;                // write position in the delay and box rings
  private box: Float32Array;     // the last `win` smoothed gains
  private sum: number;
  private env = 1;
  private rel: number;
  private qv: Float32Array; private qi: Float64Array; private head = 0; private tail = 0; private n = 0; // sliding minimum
  private i = 0;
  reduced = 0;                   // the deepest turn-down so far, as a factor (1 = never engaged)

  private gain: number;
  private ceiling: number;

  constructor(sampleRate: number, gain: number, ceiling: number, lookMs = 5, releaseMs = 120) {
    this.gain = gain; this.ceiling = ceiling;
    this.look = Math.max(1, Math.round((sampleRate * lookMs) / 1000));
    this.win = this.look + 1;
    this.box = new Float32Array(this.win).fill(1);
    this.sum = this.win;
    this.rel = 1 - Math.exp(-1 / ((releaseMs / 1000) * sampleRate));
    this.qv = new Float32Array(this.win + 1);
    this.qi = new Float64Array(this.win + 1);
    this.reduced = 1;
  }

  run(channels: Float32Array[]) {
    const C = channels.length, N = channels[0]?.length || 0, cap = this.win + 1;
    while (this.delay.length < C) this.delay.push(new Float32Array(this.look));
    for (let f = 0; f < N; f++) {
      let peak = 0;
      for (let c = 0; c < C; c++) { const v = channels[c][f] * this.gain; channels[c][f] = v; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
      const need = peak > this.ceiling ? this.ceiling / peak : 1;
      /* the lowest gain any sample in the window needs */
      while (this.n > 0 && this.qv[(this.tail - 1 + cap) % cap] >= need) { this.tail = (this.tail - 1 + cap) % cap; this.n--; }
      this.qv[this.tail] = need; this.qi[this.tail] = this.i; this.tail = (this.tail + 1) % cap; this.n++;
      while (this.qi[this.head] <= this.i - this.win) { this.head = (this.head + 1) % cap; this.n--; }
      const low = this.qv[this.head];
      /* down at once, back up slowly; then averaged over the window so the turn-down is a ramp, not a step */
      this.env = low < this.env ? low : this.env + (low - this.env) * this.rel;
      const b = this.at % this.win;
      this.sum += this.env - this.box[b]; this.box[b] = this.env;
      const g = Math.min(1, this.sum / this.win);
      if (g < this.reduced) this.reduced = g;
      const d = this.at % this.look;
      for (let c = 0; c < C; c++) { const out = this.delay[c][d] * g; this.delay[c][d] = channels[c][f]; channels[c][f] = out; }
      this.at++; this.i++;
    }
  }
}
