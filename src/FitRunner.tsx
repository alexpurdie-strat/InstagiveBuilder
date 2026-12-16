/* The fit check, run by the builder itself (blueprint §14.5 and §15). Whenever the campaign changes and has
   been left alone for a moment, the page is laid out at each of the 13 sizes in one hidden frame and measured.
   What it finds lands on the checklist, on the step that fixes it. Nobody has to remember to run it. */
import { useEffect, useRef } from "react";
import { QA_SIZES, fitCurrent, fitKey } from "../shared/fit.ts";
import { fontsHref } from "../shared/fonts.ts";
import type { Config, FitIssue, QaRun } from "../shared/schema.ts";
import { previewUrl } from "./api.ts";

type Msg = { type: string; [k: string]: any };
const HOLD = { view: "stories", set: 0, step: 0, freeze: true, t: 1200 } as const;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/* The next repaint, or a quarter second if the browser isn't painting this tab just now */
const frame = () => new Promise<void>((r) => { const t = setTimeout(r, 250); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
/* Measuring waits on the frame's own repaints, which stop while the tab is in the background */
const visible = () => new Promise<void>((r) => {
  if (!document.hidden) return r();
  const on = () => { if (!document.hidden) { document.removeEventListener("visibilitychange", on); r(); } };
  document.addEventListener("visibilitychange", on);
});

export function FitRunner({ slug, config, raw, saved, onBusy, onDone }: {
  slug: string;
  config: Config;        // what the preview shows: colors resolved
  raw: Config;           // the campaign as stored: what a run is a fingerprint of
  saved: QaRun | null;
  onBusy: (busy: boolean) => void;
  onDone: (run: QaRun) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const waiting = useRef(new Map<string, (m: Msg) => void>());
  const latest = useRef({ config, onBusy, onDone });
  latest.current = { config, onBusy, onDone };
  const runs = useRef(0);

  /* One frame for the life of the campaign: it loads once and is handed each new config, as the preview is */
  const ready = useRef<{ p: Promise<void>; res: () => void } | null>(null);
  if (!ready.current) { let res = () => {}; const p = new Promise<void>((r) => { res = r; }); ready.current = { p, res }; }
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || !e.data || typeof e.data.type !== "string") return;
      const m = e.data as Msg;
      if (m.type === "ig:ready") ready.current!.res();
      else if (m.type === "ig:fit" && typeof m.id === "string") { waiting.current.get(m.id)?.(m); waiting.current.delete(m.id); }
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);

  const key = fitKey(raw);
  const current = fitCurrent(saved, raw);
  useEffect(() => {
    if (current) { latest.current.onBusy(false); return; }
    let off = false;
    latest.current.onBusy(true);
    const post = (m: Msg) => ref.current?.contentWindow?.postMessage(m, "*");
    const measure = (id: string) => new Promise<Msg>((res, rej) => {
      const t = setTimeout(() => { waiting.current.delete(id); rej(new Error("The fit check got no answer.")); }, 12000);
      waiting.current.set(id, (m) => { clearTimeout(t); res(m); });
      post({ type: "ig:measure", id });
    });
    const run = async () => {
      const el = ref.current; if (!el) return;
      await ready.current!.p;
      const n = ++runs.current;
      post({ type: "ig:config", config: latest.current.config, fonts: fontsHref(latest.current.config), at: HOLD });
      await frame(); await frame();
      const results: QaRun["results"] = [];
      for (const [w, h] of QA_SIZES) {
        await visible();
        if (off) return;
        el.style.width = w + "px"; el.style.height = h + "px";
        /* the page re-lays itself out on its next repaint; logos and posters change heights as they arrive */
        await frame(); await frame();
        await settled(el, 1500);
        if (off) return;
        const m = await measure(`${n}:${w}x${h}`);
        results.push({ w, h, layout: String(m.layout || ""), issues: (m.issues || []) as FitIssue[] });
      }
      if (!off) latest.current.onDone({ at: new Date().toISOString(), of: key, results });
    };
    /* Wait until the edits stop. A run that fails (a frame that never answered) is tried again later. */
    let t = setTimeout(function go() {
      run().catch(() => { if (!off) t = setTimeout(go, 8000); });
    }, 2200);
    return () => { off = true; clearTimeout(t); };
  }, [key, current]);

  return (
    <div className="fit-runner" aria-hidden="true" inert>
      <iframe ref={ref} title="Fit check" tabIndex={-1} src={previewUrl(slug)} style={{ width: QA_SIZES[0][0], height: QA_SIZES[0][1] }} />
    </div>
  );
}

/* Every image in the frame has either arrived or failed, or the wait is up */
async function settled(el: HTMLIFrameElement, max: number) {
  const until = performance.now() + max;
  for (;;) {
    let doc: Document | null = null;
    try { doc = el.contentDocument; } catch { /* another origin: nothing to wait on */ }
    if (!doc || [...doc.images].every((i) => i.complete) || performance.now() > until) return;
    await sleep(60);
  }
}
