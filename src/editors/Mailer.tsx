/* The printed mailer, edited on a canvas of the mailer view itself: the title, the pieces laid on the desk at true
   size, the scan note and the open button. Whatever is selected gets its settings in a box docked below. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as RPE } from "react";
import type { PdfPage, PdfResult } from "../../shared/api.ts";
import { resolveColors } from "../../shared/color.ts";
import { cssName } from "../../shared/fonts.ts";
import { cornersOf, uid, type Piece, type QrSpot } from "../../shared/schema.ts";
import { api, fileUrl, waitJob } from "../api.ts";
import { ColorField, Field, Icon, Issues, JobView, Modal, Num, REVEAL, Text, Toggle } from "../fields.tsx";
import { useEd } from "../store.ts";
import { addPdfPages } from "../Autofill.tsx";
import { guessPieceName } from "../../shared/extract.ts";

const GROUPS = ["A · first", "B · 850 ms", "C · 1500 ms", "D", "E"];
const ROTS = [-2.4, 1.4, -1.2, 2.2, -1.8, 2.6, -0.8, 1.8];
const zoomFor = (w: number) => Math.round(Math.min(1100, Math.max(560, w * 110)));

export function newPiece(img: string, pxW: number, pxH: number, w: number, h: number, n: number, name: string, group = 0): Piece {
  return { id: uid("p-"), name, img, imgSource: null, pxW, pxH, alt: "", w, h, x: 0.3, y: 0.3, rot: ROTS[n % ROTS.length], rotMobile: ROTS[n % ROTS.length] / 2.5, z: n + 1, group, order: n, zoomWidth: zoomFor(w), qr: null };
}

/* Shelf-pack by lay-down group so nothing starts off the desk; the designer then nudges by hand */
export function autoArrange(pieces: Piece[], W: number, H: number) {
  const order = [...pieces].sort((a, b) => a.group - b.group || b.h * b.w - a.h * a.w);
  let x = 0.3, y = 0.3, row = 0;
  order.forEach((p, i) => {
    if (x + p.w > W - 0.2 && x > 0.3) { x = 0.3; y += row * 0.82; row = 0; }
    p.x = +x.toFixed(2); p.y = +Math.min(y, Math.max(0, H - p.h)).toFixed(2);
    p.rot = ROTS[i % ROTS.length]; p.rotMobile = +(p.rot / 2.5).toFixed(1);
    x += p.w * 0.86; row = Math.max(row, p.h);
  });
}

/* What is selected on the canvas: a piece, one of the mailer's own words, or the desk itself */
type Sel = { kind: "piece"; id: string } | { kind: "title" | "note" | "open" | "desk" } | null;
/* A piece as it is mid-gesture, before the change is saved on release */
type Live = { id: string; mode: "move" | "size" | "tilt"; x: number; y: number; w: number; h: number; rot: number };
const r2 = (v: number) => Math.round(v * 100) / 100;
const HAND = '"Bradley Hand","Segoe Print",cursive';

export function MailerEditor() {
  const ed = useEd();
  const { project, slug, update, patchQuiet, toast, autofill } = ed;
  const c = project.config;
  const m = c.mailer;
  const rc = resolveColors(c);
  const [sel, setSel] = useState<Sel>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [pdf, setPdf] = useState<{ job: any; pages: PdfPage[] | null } | null>(null);
  const [qrFor, setQrFor] = useState<number | null>(null);
  const [grid, setGrid] = useState(true);
  const [more, setMore] = useState(false);
  const deskRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const [atTop, setAtTop] = useState(false);
  const pdfIn = useRef<HTMLInputElement>(null);
  const artIn = useRef<HTMLInputElement>(null);
  const replaceIn = useRef<HTMLInputElement>(null);
  const si = sel?.kind === "piece" ? m.pieces.findIndex((p) => p.id === sel.id) : -1;
  const piece = si >= 0 ? m.pieces[si] : null;
  const P = `mailer.pieces.${si}`;
  const H = m.desk.height, W = m.desk.width;

  /* A field asked for from the checklist, or something clicked in the preview, opens the box that holds it */
  useEffect(() => {
    const on = (e: Event) => {
      const path = (e as CustomEvent<string>).detail || "";
      const hit = /^mailer\.pieces\.(\d+)/.exec(path);
      const p = hit && project.config.mailer.pieces[Number(hit[1])];
      if (p) { setSel({ kind: "piece", id: p.id }); if (/\.(w|h|x|y|z|rot|rotMobile|zoomWidth|group|order)$/.test(path)) setMore(true); }
      else if (path === "mailer.title") setSel({ kind: "title" });
      else if (path.startsWith("mailer.scanNote")) setSel({ kind: "note" });
      else if (path === "mailer.openLabel") setSel({ kind: "open" });
      else if (path.startsWith("mailer.desk") || path === "mailer.splash") setSel({ kind: "desk" });
    };
    addEventListener(REVEAL, on);
    return () => removeEventListener(REVEAL, on);
  }, [project.config.mailer.pieces]);

  /* ---- move, resize and tilt on the desk, saved on release ---- */
  const gest = useRef<{ p: Piece; px: number; py: number; cx: number; cy: number; d0: number; a0: number; moved: boolean } | null>(null);
  const down = (e: RPE, p: Piece, mode: Live["mode"]) => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation();
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* a pointer that's already gone */ }
    /* preventDefault keeps the browser from moving focus, so move it to the piece: a field left focused in the box
       would otherwise take the next key, Delete included */
    const pz = (e.currentTarget as Element).closest<HTMLElement>(".pz")!;
    pz.focus({ preventScroll: true });
    const box = pz.getBoundingClientRect();
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    gest.current = { p, px: e.clientX, py: e.clientY, cx, cy, d0: Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)), a0: Math.atan2(e.clientY - cy, e.clientX - cx), moved: false };
    setSel({ kind: "piece", id: p.id });
    setLive({ id: p.id, mode, x: p.x, y: p.y, w: p.w, h: p.h, rot: p.rot });
  };
  const moveG = (e: RPE) => {
    const g = gest.current;
    if (!g || !live || !deskRef.current) return;
    const { p } = g;
    g.moved = true;
    if (live.mode === "move") {
      const k = W / deskRef.current.clientWidth;
      const snap = (v: number) => (e.altKey ? r2(v) : Math.round(v * 10) / 10);
      setLive({ ...live, x: snap(p.x + (e.clientX - g.px) * k), y: snap(p.y + (e.clientY - g.py) * k) });
    } else if (live.mode === "size") {
      /* from the middle, so a tilted piece grows evenly; the shape of the printed piece is kept */
      const s = Math.hypot(e.clientX - g.cx, e.clientY - g.cy) / g.d0;
      const w = Math.min(W * 1.5, Math.max(0.5, e.altKey ? r2(p.w * s) : Math.round(p.w * s * 20) / 20));
      const h = r2(w * p.h / p.w);
      setLive({ ...live, w, h, x: r2(p.x + (p.w - w) / 2), y: r2(p.y + (p.h - h) / 2) });
    } else {
      let rot = p.rot + (Math.atan2(e.clientY - g.cy, e.clientX - g.cx) - g.a0) * 180 / Math.PI;
      rot = ((rot + 180) % 360 + 360) % 360 - 180;
      setLive({ ...live, rot: e.altKey ? Math.round(rot * 10) / 10 : Math.round(rot * 2) / 2 });
    }
  };
  const upG = () => {
    const g = gest.current; gest.current = null;
    const l = live; setLive(null);
    if (!l || !g?.moved) return;
    update((d) => {
      const q = d.config.mailer.pieces.find((x) => x.id === l.id);
      if (!q) return;
      if (l.mode === "tilt") { q.rot = l.rot; q.rotMobile = Math.round(l.rot / 2.5 * 10) / 10; }
      else { q.x = l.x; q.y = l.y; if (l.mode === "size") { q.w = l.w; q.h = l.h; } }
    });
  };
  const nudge = (e: KeyboardEvent<HTMLDivElement>, p: Piece) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel({ kind: "piece", id: p.id }); return; }
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by) return;
    e.preventDefault();
    const step = e.shiftKey ? 1 : 0.1;
    setSel({ kind: "piece", id: p.id });
    update((d) => { const q = d.config.mailer.pieces.find((x) => x.id === p.id); if (q) { q.x = r2(q.x + by[0] * step); q.y = r2(q.y + by[1] * step); } }, "nudge-" + p.id);
  };

  /* ---- adding art ---- */
  const importPdf = async (f?: File) => {
    if (!f) return;
    setPdf({ job: { steps: [{ label: "Uploading", status: "running" }], progress: 0, status: "running" }, pages: null });
    try {
      const { asset } = await api.upload(slug, f, "uploads");
      const { job } = await api.pdf(slug, { source: asset.path });
      const done = await waitJob<PdfResult>(job.id, (j) => setPdf({ job: j, pages: null }));
      setPdf({ job: done, pages: done.result!.pages });
    } catch (e: any) { setPdf((p) => ({ job: { ...(p?.job || {}), status: "error", steps: p?.job?.steps || [], error: e.message }, pages: null })); }
  };
  const addArt = async (f?: File) => {
    if (!f) return;
    try {
      const { asset } = await api.upload(slug, f, "assets/mailer");
      patchQuiet((d) => { d.assets[asset.path] = asset; });
      const pxW = asset.w || 1000, pxH = asset.h || 1000, dpi = 200;
      const p = newPiece(asset.path, pxW, pxH, +(pxW / dpi).toFixed(2), +(pxH / dpi).toFixed(2), m.pieces.length, f.name.replace(/\.[^.]+$/, ""));
      update((d) => { d.config.mailer.pieces.push(p); });
      setSel({ kind: "piece", id: p.id });
      toast("Added at 200 dpi. Drag a corner to its true size, or type it under More options.");
    } catch (e: any) { toast(e.message); }
  };
  const replaceArt = async (f?: File) => {
    if (!f || si < 0) return;
    try {
      const { asset } = await api.upload(slug, f, "assets/mailer");
      patchQuiet((d) => { d.assets[asset.path] = asset; });
      update((d) => { const q = d.config.mailer.pieces[si]; q.img = asset.path; q.imgSource = null; q.pxW = asset.w || q.pxW; q.pxH = asset.h || q.pxH; });
    } catch (e: any) { toast(e.message); }
  };
  /* Deleting a piece: its trash button, or Delete / Backspace while it's selected (not while typing in a field,
     and not with a dialog open). Undo brings it back. */
  const deletePiece = (id: string) => {
    const name = m.pieces.find((p) => p.id === id)?.name || "Piece";
    update((d) => { const a = d.config.mailer.pieces, i = a.findIndex((p) => p.id === id); if (i >= 0) a.splice(i, 1); });
    setSel(null);
    toast(`Deleted “${name}”. Undo (⌘Z) brings it back.`);
  };
  const pickedId = sel?.kind === "piece" ? sel.id : null;
  useEffect(() => {
    if (!pickedId || live) return;
    const on = (e: globalThis.KeyboardEvent) => {
      if ((e.key !== "Delete" && e.key !== "Backspace") || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input,textarea,select,[contenteditable]:not([contenteditable=false]),dialog,[role=dialog]")) return;
      if (document.querySelector("dialog[open],[role=dialog][aria-modal=true]")) return;
      e.preventDefault();
      deletePiece(pickedId);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });
  const movePiece = (d: number) => {
    const to = si + d; if (si < 0 || to < 0 || to >= m.pieces.length) return;
    update((x) => { const a = x.config.mailer.pieces; const [p] = a.splice(si, 1); a.splice(to, 0, p); });
  };

  /* The box floats over the foot of the canvas, so nothing on the canvas moves when it opens. It goes to the head
     instead when it would sit on what's selected. It doesn't move while a piece is being dragged. */
  useLayoutEffect(() => {
    if (live) return;
    const stage = stageRef.current, dock = dockRef.current;
    const el = stage?.querySelector<HTMLElement>(".pz.picked, .mc.picked");
    if (!stage || !dock || !el) { setAtTop(false); return; }
    const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect(), h = dock.offsetHeight + 24;
    const mid = (r.top + r.bottom) / 2;
    setAtTop(mid > s.bottom - h && mid > s.top + h);
  }, [sel, live, more, piece?.x, piece?.y, piece?.w, piece?.h, piece?.rot, W, H, m.desk.pieceScale, m.pieces.length]);

  const is = (kind: NonNullable<Sel>["kind"]) => sel?.kind === kind;
  const pick = (kind: "title" | "note" | "open" | "desk") => setSel(is(kind) ? null : { kind });
  const close = <button className="btn sm icon ghost" aria-label="Close" onClick={() => setSel(null)}>{Icon.x}</button>;
  const title = sel?.kind === "piece" ? piece?.name || "Piece" : is("title") ? "Title" : is("note") ? "Scan note" : is("open") ? "Open button" : "Desk";

  return (
    <div className="mpage" onKeyDown={(e) => { if (e.key === "Escape" && sel && !(e.target as Element).closest("input,textarea,select")) setSel(null); }}>
      <div className="ed-head mhead">
        <div>
          <h2>Printed mailer</h2>
          <p>Select anything on the mailer to change it; its settings open over the canvas. Drag a piece to place it, a corner to size it, the top handle to tilt it. Delete removes the selected piece.</p>
        </div>
        <div className="mtools">
          <button className="btn sm" disabled={!m.enabled} onClick={() => pdfIn.current?.click()}>{Icon.upload}Import print PDF</button>
          <button className="btn sm" disabled={!m.enabled} onClick={() => artIn.current?.click()}>{Icon.image}Add art</button>
          {m.enabled && m.pieces.some((p) => p.text?.trim()) && <button className="btn sm" onClick={() => autofill("mailer")}>{Icon.wand}Find campaign copy</button>}
          <button className="btn sm" disabled={!m.enabled || !m.pieces.length} onClick={() => update((d) => autoArrange(d.config.mailer.pieces, W, H))}>Auto-arrange</button>
          <button className="btn sm" disabled={!m.enabled} aria-pressed={is("desk")} onClick={() => pick("desk")}>{Icon.grid}Desk</button>
          <Toggle path="mailer.enabled" label="Show the mailer" />
          <input ref={pdfIn} type="file" accept="application/pdf" hidden onChange={(e) => { importPdf(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={artIn} type="file" accept="image/*" hidden onChange={(e) => { addArt(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={replaceIn} type="file" accept="image/*" hidden onChange={(e) => { replaceArt(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </div>
      {m.enabled && <div className="mnote"><Issues path="mailer.pieces" /></div>}

      <div className="mstage" ref={stageRef}>
      {!m.enabled
        ? <div className="mcanvas off"><p className="muted">Off: the page opens straight on the stories.</p></div>
        : <div className="mcanvas" style={{ "--dw": W, "--dh": H } as CSSProperties} onPointerDown={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
          <button type="button" className={`mc mc-title${is("title") ? " picked" : ""}`} aria-pressed={is("title")} onClick={() => pick("title")}>
            {c.brand.logoColor && <img src={fileUrl(slug, c.brand.logoColor)} alt="" />}
            <span className={m.title ? "" : "empty"} style={{ fontFamily: `"${cssName(c.brand.fonts.mailerTitle)}","${cssName(c.brand.fonts.body)}",system-ui,sans-serif` }}>{m.title || "Add a title"}</span>
          </button>

          <div ref={deskRef} className="desk" style={{ aspectRatio: `${W} / ${H}`, background: c.brand.colors.desk }}
            onPointerMove={moveG} onPointerUp={upG} onPointerCancel={upG} onPointerDown={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
            {grid && <div className="grid" style={{ backgroundSize: `${100 / W}% ${100 / H}%` }} />}
            {m.pieces.map((p, i) => {
              const on = piece?.id === p.id;
              const g = live?.id === p.id ? live : p;
              return (
                <div key={p.id} className={`pz${on ? " picked" : ""}`} role="button" tabIndex={0} aria-pressed={on} aria-label={`${p.name || "Piece"}, ${i + 1} of ${m.pieces.length}`}
                  style={{ left: `${(g.x / W) * 100}%`, top: `${(g.y / H) * 100}%`, width: `${(g.w / W) * 100}%`, height: `${(g.h / H) * 100}%`, transform: `scale(${m.desk.pieceScale}) rotate(${g.rot}deg)`, zIndex: on ? 999 : p.z }}
                  onPointerDown={(e) => down(e, p, "move")} onKeyDown={(e) => nudge(e, p)}>
                  <img src={fileUrl(slug, p.img)} alt="" draggable={false} />
                  {p.qr && <span className="qrm" style={{ left: `${p.qr.left}%`, top: `${p.qr.top}%`, width: `${p.qr.width}%`, height: `${p.qr.height}%` }} />}
                  <span className="ord" aria-hidden="true">{i + 1}</span>
                  {on && <>
                    {(["nw", "ne", "sw", "se"] as const).map((k) => <span key={k} className={`hd ${k}`} onPointerDown={(e) => down(e, p, "size")} />)}
                    <span className="hd tilt" onPointerDown={(e) => down(e, p, "tilt")} />
                    {live?.id === p.id && live.mode !== "move" && <span className="read" style={{ transform: `translateX(-50%) rotate(${-g.rot}deg)` }}>{live.mode === "size" ? `${g.w} × ${g.h} in` : `${g.rot}°`}</span>}
                  </>}
                </div>
              );
            })}
            {!m.pieces.length && <div className="pv-center muted" style={{ textAlign: "center" }}>Import the print PDF: each page becomes a piece at its trim size.</div>}
          </div>

          <div className="mc-bar">
            <button type="button" className={`mc mc-note${is("note") ? " picked" : ""}${m.scanNote ? "" : " empty"}`} aria-pressed={is("note")} onClick={() => pick("note")}
              style={m.scanNote ? { color: m.scanNoteColor || c.brand.colors.ink, fontFamily: `"${cssName(c.brand.fonts.handwriting)}",${HAND}` } : undefined}>{m.scanNote || "Add a scan note"}</button>
            <span className="mc-qr" title="The QR code is made on the Export step">{c.qr.file ? <img src={fileUrl(slug, c.qr.file)} alt="" /> : Icon.qr}</span>
            <button type="button" className={`mc mc-open${is("open") ? " picked" : ""}`} aria-pressed={is("open")} onClick={() => pick("open")}
              style={{ background: rc.primary, color: rc.onPrimary, borderRadius: cornersOf(c).r, fontFamily: `"${cssName(c.brand.fonts.body)}",system-ui,sans-serif` }}>{m.openLabel || "Add a label"}</button>
          </div>
        </div>}

      {m.enabled && sel && (sel.kind !== "piece" || piece) && <div ref={dockRef} className={`mdock${atTop ? " up" : ""}${live ? " away" : ""}${is("title") || is("open") ? " w1" : is("note") ? " w2" : ""}`}>
          <div className="mbox" role="group" aria-label={`${title} settings`} data-path={piece ? P : undefined}>
            <header>
              {piece && <img src={fileUrl(slug, piece.img)} alt="" />}
              <b>{title}</b>
              {piece && <span className="muted">{si + 1} of {m.pieces.length} · {piece.w} × {piece.h} in · {piece.rot}°</span>}
              <span className="spacer" />
              {piece && <>
                <button className="btn sm icon ghost" aria-label="Earlier in reading order" title="Earlier in reading order" disabled={!si} onClick={() => movePiece(-1)}>{Icon.up}</button>
                <button className="btn sm icon ghost" aria-label="Later in reading order" title="Later in reading order" disabled={si === m.pieces.length - 1} onClick={() => movePiece(1)}>{Icon.down}</button>
                <button className="btn sm ghost" onClick={() => replaceIn.current?.click()}>{Icon.upload}Replace art</button>
                <button className="btn sm ghost" aria-expanded={more} onClick={() => setMore(!more)}>More options</button>
                <button className="btn sm icon ghost danger" aria-label="Delete piece" title="Delete piece" onClick={() => piece && deletePiece(piece.id)}>{Icon.trash}</button>
              </>}
              {close}
            </header>
            {piece && more && <div className="mbox-more">
              <div className="mbox-nums">
                <Num path={P + ".w"} label="Width" step={0.01} suffix="in" />
                <Num path={P + ".h"} label="Height" step={0.01} suffix="in" />
                <Num path={P + ".x"} label="X" step={0.1} suffix="in" />
                <Num path={P + ".y"} label="Y" step={0.1} suffix="in" />
                <Num path={P + ".z"} label="Layer" />
                <Num path={P + ".rot"} label="Tilt" step={0.1} suffix="°" />
                <Num path={P + ".rotMobile"} label="Phone tilt" step={0.1} suffix="°" />
                <Num path={P + ".zoomWidth"} label="Zoom width" step={10} suffix="px" />
                <Field label="Lay-down group">
                  <select className="sel" value={piece.group} onChange={(e) => update((d) => { d.config.mailer.pieces[si].group = Number(e.target.value); })}>
                    {GROUPS.map((g, i) => <option key={i} value={i}>{g}</option>)}
                  </select>
                </Field>
                <Num path={P + ".order"} label="Order in group" />
              </div>
              <p className="hint">Groups land one after another, each piece 90 ms after the one before. The size is what donors read under the piece.</p>
            </div>}
            <div className="mbox-b">
              {piece && <div className="mbox-row">
                <Text path={P + ".name"} label="Name" hint="Shown under the piece, with its size." />
                <Text path={P + ".alt"} label="Alt text" multiline rows={2} placeholder="Describe the printed copy, as a reader would hear it." />
                <Field label="QR hotspot" hint="Tapping it opens the stories.">
                  <div className="row">
                    <button className="btn sm" onClick={() => setQrFor(si)}>{Icon.qr}{piece.qr ? "Adjust" : "Mark the QR code"}</button>
                    {piece.qr && <button className="btn sm ghost" onClick={() => update((d) => { d.config.mailer.pieces[si].qr = null; })}>Clear</button>}
                  </div>
                </Field>
              </div>}
              {is("title") && <Text path="mailer.title" label="Title" hint="Above the pieces, beside the client’s color logo. The logo is set on the Details step." />}
              {is("note") && <div className="mbox-row two">
                <Text path="mailer.scanNote" label="Scan note" hint="Handwritten, beside the QR code. Donors see it once the campaign has its code." />
                <ColorField path="mailer.scanNoteColor" label="Note color" />
              </div>}
              {is("open") && <Text path="mailer.openLabel" label="Open button" hint="Takes donors to the stories without scanning." />}
              {is("desk") && <div className="mbox-row desk-row">
                <Num path="mailer.desk.width" label="Desk width" step={0.1} suffix="in" />
                <Num path="mailer.desk.height" label="Desk height" step={0.1} suffix="in" />
                <Num path="mailer.desk.pieceScale" label="Piece scale" step={0.01} />
                <Toggle label="Inch grid" desc="A builder aid; donors never see it." checked={grid} onChange={setGrid} />
                <Toggle path="mailer.splash" label="Logo splash" desc="The client’s logo while the pieces load." />
              </div>}
            </div>
          </div>
      </div>}
      </div>

      {pdf && <PdfModal state={pdf} onClose={() => setPdf(null)} onAdd={(chosen) => {
        setPdf(null);
        addPdfPages(ed, pdf.pages || [], chosen);
      }} />}
      {qrFor != null && m.pieces[qrFor] && <QrSpotModal piece={m.pieces[qrFor]} src={fileUrl(slug, m.pieces[qrFor].imgSource || m.pieces[qrFor].img)} onClose={() => setQrFor(null)}
        onSave={(spot) => { update((d) => { d.config.mailer.pieces[qrFor].qr = spot; }); setQrFor(null); }} />}
    </div>
  );
}

function PdfModal({ state, onClose, onAdd }: { state: { job: any; pages: PdfPage[] | null }; onClose: () => void; onAdd: (c: { page: PdfPage; name: string; group: number }[]) => void }) {
  const { slug } = useEd();
  const [picks, setPicks] = useState<Record<number, { on: boolean; name: string; group: number }>>({});
  const pages = state.pages || [];
  const get = (p: PdfPage) => {
    if (picks[p.page]) return picks[p.page];
    const name = guessPieceName(p.text || "", p.w, p.h, p.page);
    return { on: true, name, group: name === "Envelope" ? 0 : name === "Letter" || name === "Note" ? 1 : 2 };
  };
  const set = (p: PdfPage, v: Partial<{ on: boolean; name: string; group: number }>) => setPicks((x) => ({ ...x, [p.page]: { ...get(p), ...v } }));
  const chosen = pages.filter((p) => get(p).on);
  return (
    <Modal title="Import print PDF" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!chosen.length} onClick={() => onAdd(chosen.map((p) => ({ page: p, name: get(p).name, group: get(p).group })))}>Add {chosen.length} pieces</button>
    </>}>
      {!state.pages ? <JobView job={state.job} /> : <>
        <p className="muted" style={{ margin: 0 }}>Each page is cropped to its trim and rendered at 300 dpi. Names are guessed from the printed text; rename them the way the print team does. Alt text comes from each page’s copy, and printed QR codes are found automatically.</p>
        <div className="pages">
          {pages.map((p) => {
            const g = get(p);
            return (
              <div key={p.page} className={`page${g.on ? "" : " off"}`}>
                <img src={fileUrl(slug, p.img)} alt={`Page ${p.page}`} />
                <label className="row" style={{ fontSize: 12 }}><input type="checkbox" checked={g.on} onChange={(e) => set(p, { on: e.target.checked })} />Page {p.page} · {p.w}×{p.h}″</label>
                <input className="inp" value={g.name} onChange={(e) => set(p, { name: e.target.value })} />
                <select className="sel" value={g.group} onChange={(e) => set(p, { group: Number(e.target.value) })}>
                  {GROUPS.slice(0, 3).map((x, i) => <option key={i} value={i}>Group {x}</option>)}
                </select>
              </div>
            );
          })}
        </div>
      </>}
    </Modal>
  );
}

/* Drag a box over the printed code */
function QrSpotModal({ piece, src, onClose, onSave }: { piece: Piece; src: string; onClose: () => void; onSave: (s: QrSpot) => void }) {
  const [box, setBox] = useState<QrSpot | null>(piece.qr);
  const ref = useRef<HTMLDivElement>(null);
  const o = useRef<{ x: number; y: number } | null>(null);
  const pt = (e: RPE) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)), y: Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)) };
  };
  const aspect = piece.pxW && piece.pxH ? piece.pxW / piece.pxH : 1;
  return (
    <Modal title={`QR hotspot · ${piece.name}`} onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: "auto" }}>Drag a square over the code, with a little quiet zone.</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!box || box.width < 1} onClick={() => box && onSave({ left: +box.left.toFixed(2), top: +box.top.toFixed(2), width: +box.width.toFixed(2), height: +box.height.toFixed(2) })}>Save hotspot</button>
    </>}>
      <div style={{ textAlign: "center" }}>
        <div ref={ref} className="qrpick"
          onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); const p = pt(e); o.current = p; setBox({ left: p.x, top: p.y, width: 0, height: 0 }); }}
          onPointerMove={(e) => {
            if (!o.current) return;
            const p = pt(e), s = o.current;
            /* keep it square on the printed page: width% × aspect = height% */
            const wv = Math.abs(p.x - s.x), hv = Math.abs(p.y - s.y);
            const side = Math.max(wv, hv / aspect);
            const w = side, h = side * aspect;
            setBox({ left: p.x < s.x ? s.x - w : s.x, top: p.y < s.y ? s.y - h : s.y, width: w, height: h });
          }}
          onPointerUp={() => { o.current = null; }}>
          <img src={src} alt="" draggable={false} />
          {box && <span className="box" style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }} />}
        </div>
      </div>
    </Modal>
  );
}
