/* Live preview: the real runtime in an iframe, fed the unsaved config over postMessage. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { resolvedConfig } from "../shared/color.ts";
import { storyLabels, type Config, type FitIssue, type PreviewAt, type StepId } from "../shared/schema.ts";
import { storyStep } from "../shared/validate.ts";
import { fileUrl } from "./api.ts";
import { Icon, Seg } from "./fields.tsx";
import { parseStoryStep } from "./JourneyRail.tsx";
import { useEd } from "./store.ts";

export const DEVICES = [
  { id: "phone", label: "Phone", w: 375, h: 812, icon: Icon.phone },
  { id: "tablet", label: "Tablet", w: 700, h: 900, icon: Icon.tablet },
  { id: "lockup", label: "Lockup", w: 820, h: 1180, icon: Icon.lockup },
  { id: "small", label: "Small laptop", w: 1024, h: 768, icon: Icon.laptop },
  { id: "laptop", label: "Laptop", w: 1440, h: 900, icon: Icon.laptop },
  { id: "desktop", label: "Desktop", w: 1920, h: 1080, icon: Icon.desktop },
] as const;
type DeviceId = (typeof DEVICES)[number]["id"];

/* Blueprint §15: the sizes every build is checked at */
export const QA_SIZES: [number, number][] = [
  [375, 812], [700, 900], [760, 600], [820, 1180], [934, 941], [1024, 768], [1040, 860],
  [1067, 941], [1079, 900], [1280, 800], [1366, 768], [1440, 900], [1920, 1080],
];

const FREEZE_T = 1200;
export function stepAt(step: StepId, c: Config, lastSet: number, lastStory = 0): PreviewAt {
  const set = Math.min(lastSet, Math.max(0, c.storySets.length - 1));
  /* steps that show "a story" stay on the one last worked on */
  const story = Math.max(0, Math.min(lastStory, (c.storySets[set]?.stories.length || 1) - 1));
  const s = parseStoryStep(step);
  if (s) return { view: "stories", set: s.set, step: s.idx, freeze: true, t: FREEZE_T };
  switch (step) {
    case "mailer": case "qr": return c.mailer.enabled ? { view: "mailer", set, step: 0 } : { view: "stories", set, step: 0, freeze: true, t: FREEZE_T };
    case "campaign": case "donate": return { view: "stories", set, step: "donate" };
    case "checkout": return { view: "stories", set, step: "checkout" };
    case "thanks": return { view: "stories", set, step: "thanks" };
    case "publish": return { view: "stories", set, step: 0 };
    default: return { view: "stories", set, step: story, freeze: true, t: FREEZE_T };
  }
}

type Msg = { type: string; [k: string]: any };

/* One runtime instance at a real CSS size, scaled down to fit */
export function Frame({ slug, config, at, w, h, scale, onMsg, live = true, title, children }: {
  slug: string; config: Config; at: PreviewAt | null; w: number; h: number; scale: number;
  onMsg?: (m: Msg, post: (m: Msg) => void) => void; live?: boolean; title?: string; children?: ReactNode;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const latest = useRef({ config, at, onMsg });
  latest.current = { config, at, onMsg };
  const post = (m: Msg) => ref.current?.contentWindow?.postMessage(m, "*");

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || !e.data || typeof e.data.type !== "string") return;
      const m = e.data as Msg;
      if (m.type === "ig:ready") {
        ready.current = true;
        post({ type: "ig:config", config: latest.current.config, at: latest.current.at });
      }
      latest.current.onMsg?.(m, post);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);

  /* Config edits rebuild the page in place (debounced); a frozen step is re-applied, a playing one keeps its place */
  const firstCfg = useRef(true);
  useEffect(() => {
    if (firstCfg.current) { firstCfg.current = false; return; }
    if (!ready.current || !live) return;
    /* Read the step when the rebuild goes out, not when the edit happened: an edit that also moves to another
       step (adding a story set) would otherwise rebuild the page at the step it just left */
    const t = setTimeout(() => {
      const now = latest.current.at;
      const playingStory = !!now && now.view === "stories" && typeof now.step === "number" && !now.freeze;
      post({ type: "ig:config", config: latest.current.config, at: playingStory ? null : now });
    }, 220);
    return () => clearTimeout(t);
  }, [config]);

  const atKey = JSON.stringify(at);
  const firstAt = useRef(true);
  useEffect(() => {
    if (firstAt.current) { firstAt.current = false; return; }
    if (ready.current && at) post({ type: "ig:goto", at });
  }, [atKey]);

  return (
    <div className={`device${w < 600 ? " phone" : ""}`} style={{ width: w * scale, height: h * scale }}>
      <iframe ref={ref} title={title || `Preview at ${w}×${h}`} src={`/preview/${encodeURIComponent(slug)}`}
        style={{ width: w, height: h, transform: `scale(${scale})` }} allow="autoplay; fullscreen" />
      {children}
    </div>
  );
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 800, h: 600 });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => set({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); set({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function describe(at: PreviewAt | null, c: Config): ReactNode {
  if (!at) return null;
  if (at.view === "mailer") return <><b>Printed mailer</b> · the desk view</>;
  const set = c.storySets[at.set];
  if (typeof at.step === "number") {
    const s = set?.stories[at.step];
    return <><b>{s ? `Story ${at.step + 1}` : "Stories"}</b>{c.storySets.length > 1 ? ` · ${set?.title}` : ""}{at.freeze ? ` · held at ${((at.t ?? FREEZE_T) / 1000).toFixed(1)} s` : " · playing"}</>;
  }
  return <b>{{ donate: "Gift page", checkout: "Checkout", thanks: "Thank-you" }[at.step]}</b>;
}

export function Preview() {
  const { project, slug, step, select, reveal, toast, patchQuiet } = useEd();
  const config = useMemo(() => resolvedConfig(project.config) as Config, [project.config]);
  const [mode, setMode] = useState<"single" | "journey" | "qa">("single");
  const [dev, setDev] = useState<DeviceId>("phone");
  const [playing, setPlaying] = useState(false);
  const lastSet = useRef(0), lastStory = useRef(0);
  const ss = parseStoryStep(step);
  if (ss) { lastSet.current = ss.set; lastStory.current = ss.idx; }
  const base = stepAt(step, project.config, lastSet.current, lastStory.current);
  /* Click to edit: a click on something in the preview goes to its field. Off, the page works as a donor's would. */
  const [edit, setEdit] = useState(() => { try { return sessionStorage.getItem("ig.clickedit") !== "0"; } catch { return true; } });
  useEffect(() => {
    try { sessionStorage.setItem("ig.clickedit", edit ? "1" : "0"); } catch { /* private mode */ }
    postRef.current?.({ type: "ig:edit", on: edit });
  }, [edit]);
  const at: PreviewAt = playing && base.freeze ? { ...base, freeze: false } : base;
  useEffect(() => { setPlaying(false); }, [step]);
  const [live, setLive] = useState<PreviewAt | null>(null);
  const device = DEVICES.find((d) => d.id === dev)!;
  const [areaRef, area] = useSize<HTMLDivElement>();
  const scale = Math.min(1, (area.w - 48) / device.w, (area.h - 64) / device.h);
  const postRef = useRef<((m: Msg) => void) | null>(null);

  const onMsg = (m: Msg, post: (m: Msg) => void) => {
    postRef.current = post;
    if (m.type === "ig:ready") post({ type: "ig:edit", on: edit });
    else if (m.type === "ig:edit-at" && typeof m.path === "string") reveal(m.path);
    if (m.type === "ig:state") setLive(m.at);
    else if (m.type === "ig:handoff") toast(`Checkout hands off to ${m.url}`);
    else if (m.type === "ig:set" && typeof m.set === "number") select(storyStep(m.set, 0));
  };

  return (
    <section className="preview" aria-label="Preview">
      <div className="pv-bar">
        <Seg value={mode} onChange={setMode} options={[
          { value: "single", label: "Preview", icon: Icon.single },
          { value: "journey", label: "Journey", icon: Icon.route },
          { value: "qa", label: "Fit check", icon: Icon.grid },
        ]} />
        {mode === "single" && <>
          <Seg value={dev} onChange={setDev} options={DEVICES.map((d) => ({ value: d.id, label: "", icon: d.icon, title: `${d.label} ${d.w}×${d.h}` }))} />
          <button className="btn sm icon pv-edit" aria-pressed={edit} aria-label="Click to edit" title={edit ? "Click to edit is on: a click in the preview goes to that field. Turn it off to use the page as a donor would." : "Click to edit is off. Turn it on to click something in the preview and go to its field."} onClick={() => setEdit((v) => !v)}>{Icon.pointer}</button>
          <span className="pv-at">{describe(live && !at.freeze ? live : at, project.config)}</span>
          <span className="spacer" />
          {base.freeze && <button className={`btn sm${playing ? "" : " primary"}`} onClick={() => setPlaying((p) => !p)}>{playing ? Icon.pause : Icon.play}{playing ? "Hold" : "Play"}</button>}
          {base.view === "mailer" && <button className="btn sm" onClick={() => postRef.current?.({ type: "ig:intro" })}>{Icon.refresh}Replay intro</button>}
        </>}
      </div>
      <div className="pv-area" ref={areaRef}>
        {mode === "single" && (
          <div className="pv-center">
            <div style={{ position: "relative" }}>
              <Frame slug={slug} config={config} at={at} w={device.w} h={device.h} scale={Math.max(0.1, scale)} onMsg={onMsg}>
                {/* A story is held on one frame for editing. With click to edit off, the whole phone is the play button. */}
                {base.freeze && !playing && <button className={`pv-play${edit ? " spot" : ""}`} onClick={() => setPlaying(true)} aria-label="Play this story" title="Play this story"><span>{Icon.play}</span></button>}
              </Frame>
              <div className="device-cap">{device.label} · {device.w}×{device.h}{scale < 1 ? ` · ${Math.round(scale * 100)}%` : ""}</div>
            </div>
          </div>
        )}
        {mode === "journey" && <Journey config={config} />}
        {mode === "qa" && <FitCheck config={config} onSave={(qa) => patchQuiet((d) => { d.qa = qa; }, true)} />}
      </div>
    </section>
  );
}

/* The whole donor path side by side, each card a frozen phone */
function Journey({ config }: { config: Config }) {
  const { project, slug, step, select } = useEd();
  const c = project.config;
  const set = Math.min(parseStoryStep(step)?.set ?? 0, c.storySets.length - 1);
  const W = 375, H = 812, S = 0.42;
  const cards: { id: StepId; label: ReactNode; at?: PreviewAt; node?: ReactNode }[] = [];
  if (c.mailer.enabled) cards.push({ id: "mailer", label: "Printed mailer", at: { view: "mailer", set, step: 0 } });
  cards.push({
    id: "qr", label: "Scan",
    node: <div className="device qrcard" style={{ width: W * S, height: H * S }}>
      {c.qr.file ? <img src={fileUrl(slug, c.qr.file)} alt="The campaign QR code" /> : <span className="muted">No QR code yet</span>}
      <small className="muted mono" style={{ wordBreak: "break-all" }}>{c.build.baseUrl}</small>
    </div>,
  });
  c.storySets[set]?.stories.forEach((s, i) => cards.push({ id: storyStep(set, i), label: <>{i + 1}. {storyLabels(s, i).label}</>, at: { view: "stories", set, step: i, freeze: true, t: FREEZE_T } }));
  cards.push({ id: "donate", label: "Give", at: { view: "stories", set, step: "donate" } });
  cards.push({ id: "checkout", label: c.payment.mode === "redirect" ? "Hand-off" : "Checkout", at: { view: "stories", set, step: "checkout" } });
  cards.push({ id: "thanks", label: "Thank-you", at: { view: "stories", set, step: "thanks" } });
  return (
    <div className="pv-scroll">
      <div className="journey">
        {cards.map((k, i) => (
          <div key={k.id} className="row" style={{ alignItems: "flex-start", gap: 28 }}>
            {i > 0 && <span className="jarrow" style={{ marginTop: (H * S) / 2 }}>{Icon.right}</span>}
            <div className="jcard" aria-current={step === k.id} onClick={() => select(k.id)}>
              <header>{k.label}</header>
              {k.node ?? <div style={{ pointerEvents: "none" }}><Frame slug={slug} config={config} at={k.at!} w={W} h={H} scale={S} /></div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* Blueprint §14.5: render every QA size, measure overflow and clipping, and keep the result for the export README */
function FitCheck({ config, onSave }: { config: Config; onSave: (qa: NonNullable<ReturnType<typeof useEd>["project"]["qa"]>) => void }) {
  const { project, slug } = useEd();
  const [run, setRun] = useState(0);
  const [res, setRes] = useState<Record<string, { layout: string; issues: FitIssue[] }>>({});
  const [active, setActive] = useState(0);
  const CELL = 250;
  const keys = QA_SIZES.map(([w, h]) => `${w}x${h}`);
  const done = keys.filter((k) => res[k]).length;

  useEffect(() => {
    if (!run || done < keys.length) return;
    onSave({ at: new Date().toISOString(), results: QA_SIZES.map(([w, h]) => ({ w, h, ...res[`${w}x${h}`] })) });
  }, [done, run]);

  const start = () => { setRes({}); setActive(0); setRun((r) => r + 1); };
  useEffect(() => { start(); }, []);
  const saved = project.qa;
  const errs = Object.values(res).reduce((n, r) => n + r.issues.filter((i) => i.level === "error").length, 0);
  const warns = Object.values(res).reduce((n, r) => n + r.issues.filter((i) => i.level === "warn").length, 0);

  return (
    <div className="pv-scroll">
      <div className="row" style={{ marginBottom: 16 }}>
        <b style={{ color: "var(--ink)" }}>{done < keys.length ? `Measuring ${done + 1} of ${keys.length}…` : errs + warns ? `${errs} to fix, ${warns} to check across ${keys.length} sizes` : `All ${keys.length} sizes fit`}</b>
        <span className="muted">Every story, the CTA, the gift panel with Dedicate open and closed, the side column and the ring row.</span>
        <span className="spacer" />
        <button className="btn sm" onClick={start} disabled={done < keys.length}>{Icon.refresh}Run again</button>
      </div>
      {saved && done === 0 && <p className="muted">Last saved run: {new Date(saved.at).toLocaleString()}</p>}
      <div className="qa">
        {QA_SIZES.map(([w, h], i) => {
          const k = `${w}x${h}`, r = res[k];
          const scale = CELL / w;
          return (
            <div className="qacell" key={k + run}>
              <header>{w} × {h}<small>{r?.layout || (i <= active + 2 ? "measuring…" : "queued")}</small><span className="spacer" />
                {r && (r.issues.length ? <span className={`badge ${r.issues.some((x) => x.level === "error") ? "err" : "warn"}`}>{r.issues.length}</span> : <span className="badge ok">{Icon.check}</span>)}</header>
              {i <= active + 2
                ? <div style={{ pointerEvents: "none" }}><Frame slug={slug} config={config} at={{ view: "stories", set: 0, step: 0, freeze: true, t: FREEZE_T }} w={w} h={h} scale={scale} live={false}
                    onMsg={(m, post) => {
                      if (m.type === "ig:ready") setTimeout(() => post({ type: "ig:measure", id: k }), 600);
                      if (m.type === "ig:fit" && m.id === k) { setRes((p) => ({ ...p, [k]: { layout: m.layout, issues: m.issues || [] } })); setActive((a) => Math.max(a, i + 1)); }
                    }} /></div>
                : <div className="device" style={{ width: CELL, height: h * scale, background: "var(--k8)" }} />}
              {r && r.issues.length > 0 && <ul>{r.issues.map((x, j) => <li key={j} className={`issue ${x.level === "error" ? "error" : "warn"}`}>{Icon.warn}<span>{x.msg}</span></li>)}</ul>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
