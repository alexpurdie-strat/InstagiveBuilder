import { useEffect, useRef } from "react";

/* The dithered field from the RKD Brand Hub's home page (brand-hub80b91e.netlify.app, the #field canvas in its
   site.js), itself a port of RKD's ordered dither: a 4×4 Bayer pattern of small squares on a 6px grid, thick at
   the sides and bottom of the page, drifting slowly, and gathering in a 160px cluster around the cursor.
   The numbers below are the hub's, so the two pages match. Decorative only: it draws in the element's text color
   (Editorial Black, set in CSS) at 42%, and with reduced motion it draws one still frame and ignores the cursor. */

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const CELL = 6;

const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export function DitherFog({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    let W = 0, H = 0, cols = 0, rows = 0, raf = 0, last = 0, mx = -1e4, my = -1e4, ink = "";
    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(W / CELL); rows = Math.ceil(H / CELL);
      ink = getComputedStyle(cv).color;
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H); ctx.fillStyle = ink; ctx.globalAlpha = 0.42; ctx.beginPath();
      const tt = t * 0.00004;
      for (let y = 0; y < rows; y++) {
        const ny = y / rows;
        for (let x = 0; x < cols; x++) {
          const nx = x / cols, ex = Math.abs(nx - 0.5) * 2, ey = Math.abs(ny - 0.5) * 2;
          /* thick at the edges, clear in the middle, and held back from the very top of the page */
          const edge = Math.max(0, Math.max(ex * 1.05, ey * 0.9) - 0.55) / 0.45 * Math.min(1, Math.max(0, (y * CELL - 80) / 120));
          const n = vnoise(x * 0.035 + tt * 40, y * 0.035 - tt * 25) * 0.65 + vnoise(x * 0.09 - tt * 60, y * 0.09) * 0.35;
          let d = edge * edge * 1.25 * n * 1.4 - 0.08;
          /* the cursor gathers dots around it */
          const dx = x * CELL - mx, dy = y * CELL - my, md = Math.sqrt(dx * dx + dy * dy);
          if (md < 160) d += (1 - md / 160) * 0.35;
          if (d > BAYER[(y & 3) * 4 + (x & 3)]) ctx.rect(x * CELL + 1, y * CELL + 1, CELL - 3, CELL - 3);
        }
      }
      ctx.fill();
    };
    const loop = (t: number) => { if (t - last > 40) { draw(t); last = t; } raf = requestAnimationFrame(loop); };
    const move = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; };
    const away = (e: MouseEvent) => { if (!e.relatedTarget) { mx = -1e4; my = -1e4; } };
    const ro = new ResizeObserver(() => { resize(); draw(performance.now()); });
    resize(); draw(0); ro.observe(cv);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!reduce) {
      if (fine) { addEventListener("pointermove", move, { passive: true }); document.addEventListener("mouseout", away); }
      raf = requestAnimationFrame(loop);
    }
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      removeEventListener("pointermove", move); document.removeEventListener("mouseout", away);
    };
  }, []);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
