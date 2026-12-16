/* Form fields bound to config paths, with live counts and the validator's issues inline. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { emToStars, starsToEm } from "../shared/rich.ts";
import { titleStars, type Story } from "../shared/schema.ts";
import { api, fileUrl } from "./api.ts";
import { getIn, setIn, useEd } from "./store.ts";

export const Icon = {
  check: <svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10" /></svg>,
  pointer: <svg viewBox="0 0 24 24"><path d="M6 3.5l12 8.2-5.2 1.1 3 5.6-2.2 1.2-3-5.7L6 17.5z" /></svg>,
  wand: <svg viewBox="0 0 24 24"><path d="M4 20L15 9M13 7l4 4M17 3v3M15.5 4.5h3M20 8v2M19 9h2M9 3v2M8 4h2" /></svg>,
  warn: <svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5v.5" /><circle cx="12" cy="12" r="9" /></svg>,
  info: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></svg>,
  upload: <svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></svg>,
  image: <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M3 17l5-5 4 4 3-3 6 6" /></svg>,
  film: <svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M10 9l5 3-5 3z" /></svg>,
  plus: <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>,
  x: <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>,
  trash: <svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>,
  up: <svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" /></svg>,
  down: <svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6" /></svg>,
  left: <svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" /></svg>,
  right: <svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6" /></svg>,
  undo: <svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>,
  redo: <svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>,
  ext: <svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>,
  play: <svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z" /></svg>,
  pause: <svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" /></svg>,
  phone: <svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></svg>,
  tablet: <svg viewBox="0 0 24 24"><rect x="5" y="2.5" width="14" height="19" rx="2" /><path d="M11 18.5h2" /></svg>,
  lockup: <svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="15" rx="1.5" /><path d="M14 6h7M14 10h5M14 15h7" /></svg>,
  laptop: <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 19h20" /></svg>,
  desktop: <svg viewBox="0 0 24 24"><rect x="2.5" y="3.5" width="19" height="13" rx="1.5" /><path d="M9 20.5h6M12 16.5v4" /></svg>,
  grid: <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>,
  route: <svg viewBox="0 0 24 24"><circle cx="5" cy="6" r="2" /><circle cx="19" cy="18" r="2" /><path d="M7 6h8a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h8" /></svg>,
  single: <svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2" /></svg>,
  refresh: <svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>,
  folder: <svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  copy: <svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>,
  qr: <svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 20h2M20 14v2" /></svg>,
  mail: <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>,
  brand: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18M3 12h18" /></svg>,
  flag: <svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>,
  heart: <svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 7.5 2.7C19.5 15.4 12 20 12 20z" /></svg>,
  card: <svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 10h19M6 15h4" /></svg>,
  star: <svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" /></svg>,
  ship: <svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 20h14" /></svg>,
  button: <svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="8" /><path d="M15 12h3" /></svg>,
  chev: <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></svg>,
};

export function Section({ title, lede, right, path, children }: { title: string; lede?: ReactNode; right?: ReactNode; path?: string; children: ReactNode }) {
  return (
    <section className="sec" data-path={path}>
      <div className="sec-h"><h3>{title}</h3><span className="spacer" />{right}</div>
      {lede && <p className="lede">{lede}</p>}
      <div className="fields">{children}</div>
    </section>
  );
}

/* ---------- showing one field ---------- */

/* Sent before a field is looked for, so a closed "More options" holding it opens and the desk selects the piece */
export const REVEAL = "ig:reveal";
const within = (paths: string[], p: string) => paths.some((x) => p === x || p.startsWith(x + ".") || (x.endsWith(".") && p.startsWith(x)));
/* The field for a config path; failing that, the nearest thing above it (a story's video section, a step's first field) */
function findField(path: string, exact: boolean): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(".editor [data-path]")];
  if (exact) return all.find((e) => e.dataset.path === path) || null;
  for (let p = path; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : "") {
    const hit = all.find((e) => e.dataset.path === p) || all.find((e) => e.dataset.path!.startsWith(p + "."));
    if (hit) return hit;
    if (!p.includes(".")) break;
  }
  return null;
}
/* Scroll the editor column, and only it, so `el` sits in the middle (or at the top, under the sticky header) */
function bringIntoView(el: HTMLElement, top = false) {
  const box = el.closest<HTMLElement>(".editor");
  if (!box) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  const gap = top ? 0 : Math.max(88, (b.height - r.height) / 2);
  box.scrollTo({ top: box.scrollTop + r.top - b.top - gap, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
/* Scroll to a field, put the cursor in it and mark it for a moment. The page may still be drawing the step, and
   a closed section may still be opening, so the field itself gets a few tries before something near it will do. */
export function revealField(path: string, part: string, tries = 0) {
  window.dispatchEvent(new CustomEvent(REVEAL, { detail: path }));
  setTimeout(() => {
    const el = findField(path, tries < 4);
    if (!el) {
      if (tries < 6) return revealField(path, part, tries + 1);
      const p = document.querySelector<HTMLElement>(`.editor [data-part="${part}"]`);
      if (p) bringIntoView(p, true);
      return;
    }
    bringIntoView(el);
    el.querySelector<HTMLElement>("input:not([type=file]):not([type=hidden]),textarea,select")?.focus({ preventScroll: true });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  }, tries ? 70 : 30);
}

/* Settings most campaigns leave alone sit behind this, closed. Each step shows only what changes per campaign.
   `paths` are the config paths inside (a path covers everything under it): anything there that still needs
   attention is counted on the closed row, and an error opens it, so nothing that matters is hidden.
   Open or closed is remembered for the browser session, per `id`. */
export function More({ id, label = "More options", note, paths = [], block, children }: {
  id: string; label?: string; note?: ReactNode; paths?: string[]; block?: boolean; children: ReactNode;
}) {
  const { issues } = useEd();
  const key = "ig.more." + id;
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem(key) === "1"; } catch { return false; } });
  const inside = (p: string) => within(paths, p);
  /* a click in the preview on something kept in here opens it */
  useEffect(() => {
    const on = (e: Event) => { if (inside((e as CustomEvent<string>).detail)) setOpen(true); };
    addEventListener(REVEAL, on);
    return () => removeEventListener(REVEAL, on);
  }, [paths.join("|")]);
  const mine = issues.filter((i) => i.level !== "info" && inside(i.path));
  const hasError = mine.some((i) => i.level === "error");
  const todo = mine.length;
  const shown = open || hasError;
  const toggle = () => { const v = !shown; setOpen(v); try { sessionStorage.setItem(key, v ? "1" : "0"); } catch { /* private mode */ } };
  return (
    <div className={`more${block ? " block" : ""}${shown ? " open" : ""}`}>
      <button type="button" className="more-h" aria-expanded={shown} onClick={toggle} disabled={hasError && shown}>
        <span className="chev">{Icon.chev}</span>
        <b>{label}</b>
        {note && <small>{note}</small>}
        {todo > 0 && <span className={`badge ${hasError ? "err" : "warn"}`} title={`${todo} to check in here`}>{todo}</span>}
      </button>
      {shown && <div className={block ? "more-b" : "more-b fields"}>{children}</div>}
    </div>
  );
}

export function Issues({ path, prefix }: { path: string; prefix?: boolean }) {
  const { issues, select } = useEd();
  const mine = issues.filter((i) => (prefix ? i.path.startsWith(path) : i.path === path));
  if (!mine.length) return null;
  return (
    <div className="issues">
      {mine.map((i, k) => (
        <div key={k} className={`issue ${i.level}`}>{i.level === "info" ? Icon.info : Icon.warn}<span>{i.msg}</span>
          {prefix && <button onClick={() => select(i.step)} hidden>Go</button>}</div>
      ))}
    </div>
  );
}

export function useBind<T = any>(path: string): [T, (v: T) => void] {
  const { project, update } = useEd();
  const value = getIn(project.config, path) as T;
  return [value, (v: T) => update((d) => { setIn(d.config, path, v); if (d.filled?.[path]) delete d.filled[path]; }, path)];
}


export function Field({ label, hint, count, path, children }: {
  label?: ReactNode; hint?: ReactNode; path?: string; children: ReactNode;
  count?: { n: number; warn?: number; max?: number };
}) {
  let cc = "";
  if (count) cc = count.max && count.n > count.max ? "err" : count.warn && count.n > count.warn ? "warn" : "";
  return (
    <div className="field" data-path={path}>
      {(label || count) && <div className="lbl">{label}{count && <span className={`count ${cc}`}>{count.n}{count.max || count.warn ? ` / ${count.max || count.warn}` : ""}</span>}</div>}
      {children}
      {hint && <div className="hint">{hint}</div>}
      {path && <Issues path={path} />}
    </div>
  );
}

export function Text({ path, label, hint, warn, max, placeholder, mono, multiline, rows }: {
  path: string; label?: ReactNode; hint?: ReactNode; warn?: number; max?: number; placeholder?: string; mono?: boolean; multiline?: boolean; rows?: number;
}) {
  const [v, set] = useBind<string>(path);
  const val = v ?? "";
  const count = warn || max ? { n: val.length, warn, max } : undefined;
  return (
    <Field label={label} hint={hint} count={count} path={path}>
      {multiline
        ? <textarea className="ta" rows={rows || 3} value={val} placeholder={placeholder} onChange={(e) => set(e.target.value)} />
        : <input className={`inp${mono ? " mono" : ""}${max && val.length > max ? " bad" : ""}`} value={val} placeholder={placeholder} onChange={(e) => set(e.target.value)} />}
    </Field>
  );
}

/* Emphasis is color, not italics: the builder edits <em> as *asterisks* */
export function Rich({ path, label, hint, warn, max, multiline }: { path: string; label?: ReactNode; hint?: ReactNode; warn?: number; max?: number; multiline?: boolean }) {
  const [v, set] = useBind<string>(path);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const shown = emToStars(v || "");
  const emphasize = () => {
    const el = ref.current; if (!el) return;
    const a = el.selectionStart ?? 0, b = el.selectionEnd ?? 0;
    if (a === b) return;
    const s = shown.slice(0, a) + "*" + shown.slice(a, b) + "*" + shown.slice(b);
    set(starsToEm(s));
  };
  const plainLen = shown.replace(/\*/g, "").length;
  return (
    <Field label={label} path={path} count={warn || max ? { n: plainLen, warn, max } : undefined}
      hint={<>{hint}{hint ? " " : ""}Wrap words in <span className="mono">*asterisks*</span> to color them, or select and press <button type="button" className="btn sm" style={{ height: 20, padding: "0 6px" }} onMouseDown={(e) => { e.preventDefault(); emphasize(); }}>Color</button></>}>
      {multiline
        ? <textarea ref={ref} className="ta" rows={2} value={shown} onChange={(e) => set(starsToEm(e.target.value))} />
        : <input ref={ref} className="inp" value={shown} onChange={(e) => set(starsToEm(e.target.value))} />}
    </Field>
  );
}

/* A story's title: one line, asterisks around the words to color. `P` is the story's path. */
export function StoryTitle({ P, label = "Title" }: { P: string; label?: ReactNode }) {
  const { project, update } = useEd();
  const ref = useRef<HTMLInputElement>(null);
  const s = getIn(project.config, P) as Story | undefined;
  if (!s) return null;
  const shown = titleStars(s);
  const set = (text: string) => update((d) => {
    const y = getIn(d.config, P) as Story;
    y.lead = ""; y.name = starsToEm(text);
    if (d.filled) { delete d.filled[P + ".lead"]; delete d.filled[P + ".name"]; }
  }, P + ".title");
  const emphasize = () => {
    const el = ref.current; if (!el) return;
    const a = el.selectionStart ?? 0, b = el.selectionEnd ?? 0;
    if (a !== b) set(shown.slice(0, a) + "*" + shown.slice(a, b) + "*" + shown.slice(b));
  };
  return (
    <Field label={label} path={P + ".name"} count={{ n: shown.replace(/\*/g, "").length, warn: 60, max: 80 }}
      hint={<>Put <span className="mono">*asterisks*</span> around the words to show in the client’s color, or select them and press <button type="button" className="btn sm" style={{ height: 20, padding: "0 6px" }} onMouseDown={(e) => e.preventDefault()} onClick={emphasize}>Color</button></>}>
      <input ref={ref} className="inp" value={shown} placeholder="I never thought *I’d be the one calling.*" onChange={(e) => set(e.target.value)} />
    </Field>
  );
}

export function Num({ path, label, hint, step, min, max, suffix, width }: { path: string; label?: ReactNode; hint?: ReactNode; step?: number; min?: number; max?: number; suffix?: string; width?: number }) {
  const [v, set] = useBind<number>(path);
  return (
    <Field label={label} hint={hint} path={path}>
      <div className="row">
        <input className="inp" type="number" style={width ? { width } : undefined} value={Number.isFinite(v) ? v : ""} step={step ?? 1} min={min} max={max}
          onChange={(e) => set(e.target.value === "" ? 0 : Number(e.target.value))} />
        {suffix && <span className="muted">{suffix}</span>}
      </div>
    </Field>
  );
}

export function Toggle({ path, label, desc, checked, onChange }: { path?: string; label: ReactNode; desc?: ReactNode; checked?: boolean; onChange?: (v: boolean) => void }) {
  const bound = path ? useBind<boolean>(path) : null;
  const val = bound ? !!bound[0] : !!checked;
  const set = bound ? bound[1] : onChange!;
  return (
    <label className="toggle">
      <input type="checkbox" checked={val} onChange={(e) => set(e.target.checked)} />
      <span className="sw" />
      <span className="tl"><b>{label}</b>{desc && <small>{desc}</small>}</span>
    </label>
  );
}

export function Select({ path, label, hint, options }: { path: string; label?: ReactNode; hint?: ReactNode; options: (string | { value: string; label: string })[] }) {
  const [v, set] = useBind<string>(path);
  return (
    <Field label={label} hint={hint} path={path}>
      <select className="sel" value={v} onChange={(e) => set(e.target.value)}>
        {v && !options.some((o) => (typeof o === "string" ? o : o.value) === v) && <option>{v}</option>}
        {options.map((o) => typeof o === "string" ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  );
}

export function ColorField({ path, label, hint, locked, value: override }: { path: string; label: string; hint?: ReactNode; locked?: boolean; value?: string }) {
  const [v, set] = useBind<string>(path);
  const shown = override ?? v;
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (s: string) => { const h = s.trim().startsWith("#") ? s.trim() : "#" + s.trim(); if (/^#[0-9a-f]{6}$/i.test(h)) set(h.toUpperCase()); };
  return (
    <Field label={label} hint={hint} path={path}>
      <div className={`color${locked ? " locked" : ""}`}>
        <span className="sw" style={{ background: shown }}>{!locked && <input type="color" value={shown} onChange={(e) => set(e.target.value.toUpperCase())} />}</span>
        <input className="inp" value={draft ?? shown} disabled={locked} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft != null) commit(draft); setDraft(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { commit((e.target as HTMLInputElement).value); setDraft(null); } }} />
      </div>
    </Field>
  );
}

/* Upload an image to the project and store its path at `path` */
export function AssetField({ path, label, hint, accept = "image/*", dir = "assets/brand", bg = "light", onUploaded }: {
  path: string; label: ReactNode; hint?: ReactNode; accept?: string; dir?: string; bg?: "light" | "dark" | "primary"; onUploaded?: (assetPath: string) => void;
}) {
  const { slug, project, update, patchQuiet, toast } = useEd();
  const [v, set] = useBind<string | null>(path);
  const [busy, setBusy] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const info = v ? project.assets[v] : null;
  const go = async (f: File | undefined) => {
    if (!f) return;
    setBusy(0);
    try {
      const { asset } = await api.upload(slug, f, dir, setBusy);
      patchQuiet((d) => { d.assets[asset.path] = asset; });
      if (onUploaded) onUploaded(asset.path); else update((d) => setIn(d.config, path, asset.path));
    } catch (e: any) { toast("Upload failed: " + e.message); }
    setBusy(null);
  };
  const bgStyle = bg === "primary" ? { background: project.config.brand.colors.primary } : undefined;
  return (
    <Field label={label} hint={hint} path={path}>
      <div className={`asset${drag ? " drag" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); go(e.dataTransfer.files[0]); }}>
        <div className={`thumb${bg === "dark" ? " dark" : ""}`} style={bgStyle}>{v ? <img src={fileUrl(slug, v)} alt="" /> : Icon.image}</div>
        <div className="meta">
          <b>{busy != null ? `Uploading… ${Math.round(busy * 100)}%` : v ? v.split("/").pop() : "Drop a file or choose one"}</b>
          {info?.w ? `${info.w} × ${info.h}px` : v ? "" : "PNG, SVG or JPEG"}
        </div>
        <button type="button" className="btn sm" onClick={() => input.current?.click()}>{v ? "Replace" : "Choose"}</button>
        {v && <button type="button" className="btn sm icon ghost" aria-label="Remove" onClick={() => set(null)}>{Icon.x}</button>}
        <input ref={input} type="file" accept={accept} hidden onChange={(e) => { go(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
    </Field>
  );
}

export function LinkList({ path, label, hint }: { path: string; label: ReactNode; hint?: ReactNode }) {
  const [list, set] = useBind<{ label: string; url: string }[]>(path);
  const edit = (i: number, k: "label" | "url", val: string) => set(list.map((l, j) => (j === i ? { ...l, [k]: val } : l)));
  const move = (i: number, d: number) => { const a = [...list]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); set(a); };
  return (
    <Field label={label} hint={hint} path={path}>
      <div className="lrows">
        {list.map((l, i) => (
          <div className="lrow" key={i}>
            <input className="inp" value={l.label} placeholder="Label" onChange={(e) => edit(i, "label", e.target.value)} />
            <input className="inp mono" value={l.url} placeholder="https://" onChange={(e) => edit(i, "url", e.target.value)} />
            <div className="row" style={{ gap: 2 }}>
              <button type="button" className="btn sm icon ghost" disabled={!i} aria-label="Move up" onClick={() => move(i, -1)}>{Icon.up}</button>
              <button type="button" className="btn sm icon ghost" aria-label="Remove" onClick={() => set(list.filter((_, j) => j !== i))}>{Icon.x}</button>
            </div>
          </div>
        ))}
        <div><button type="button" className="btn sm" onClick={() => set([...list, { label: "", url: "" }])}>{Icon.plus}Add link</button></div>
      </div>
    </Field>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode; icon?: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group">
      {options.map((o) => <button key={o.value} type="button" title={o.title} aria-label={o.label ? undefined : o.title} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.icon}{o.label ? <span>{o.label}</span> : null}</button>)}
    </div>
  );
}

export function JobView({ job }: { job: { steps: { label: string; status: string; detail?: string }[]; progress: number; status: string; error?: string } | null }) {
  if (!job) return null;
  return (
    <div className="job">
      <ol>{job.steps.map((s, i) => <li key={i} className={s.status}><i />{s.label}{s.detail && <small>{s.detail}</small>}</li>)}</ol>
      {job.status === "running" && job.progress > 0 && job.progress < 1 && <div className="pbar"><i style={{ width: `${job.progress * 100}%` }} /></div>}
      {job.error && <div className="issue error" style={{ marginTop: 8 }}>{Icon.warn}<span>{job.error}</span></div>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true">
        <header><h3>{title}</h3><span className="spacer" /><button className="btn icon ghost" aria-label="Close" onClick={onClose}>{Icon.x}</button></header>
        <div className="mb">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}
