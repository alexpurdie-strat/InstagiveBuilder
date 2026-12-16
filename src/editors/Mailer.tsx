/* The printed mailer: pieces laid on a desk at true size, in reading order, with the QR hotspots. */
import { useEffect, useRef, useState, type PointerEvent as RPE } from "react";
import type { PdfPage, PdfResult } from "../../shared/api.ts";
import { uid, type Piece, type QrSpot } from "../../shared/schema.ts";
import { api, fileUrl, waitJob } from "../api.ts";
import { ColorField, Field, Icon, Issues, JobView, Modal, Num, REVEAL, Section, Text, Toggle, More } from "../fields.tsx";
import { useEd } from "../store.ts";
import { Head } from "./index.tsx";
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

export function MailerEditor() {
  const ed = useEd();
  const { project, slug, update, patchQuiet, toast, autofill } = ed;
  const c = project.config;
  const m = c.mailer;
  const [sel, setSel] = useState<string | null>(m.pieces[0]?.id ?? null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pdf, setPdf] = useState<{ job: any; pages: PdfPage[] | null } | null>(null);
  const [qrFor, setQrFor] = useState<number | null>(null);
  const [grid, setGrid] = useState(true);
  const deskRef = useRef<HTMLDivElement>(null);
  const pdfIn = useRef<HTMLInputElement>(null);
  const artIn = useRef<HTMLInputElement>(null);
  const replaceIn = useRef<HTMLInputElement>(null);
  const si = m.pieces.findIndex((p) => p.id === sel);
  /* a piece clicked in the preview is the one selected here */
  useEffect(() => {
    const on = (e: Event) => {
      const hit = /^mailer\.pieces\.(\d+)/.exec((e as CustomEvent<string>).detail);
      const p = hit && project.config.mailer.pieces[Number(hit[1])];
      if (p) setSel(p.id);
    };
    addEventListener(REVEAL, on);
    return () => removeEventListener(REVEAL, on);
  }, [project.config.mailer.pieces]);
  const piece = si >= 0 ? m.pieces[si] : null;
  const P = `mailer.pieces.${si}`;

  /* ---- drag on the desk, committed on release ---- */
  const start = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  const down = (e: RPE, p: Piece) => {
    e.preventDefault(); (e.target as Element).setPointerCapture(e.pointerId);
    setSel(p.id); start.current = { px: e.clientX, py: e.clientY, x: p.x, y: p.y, moved: false };
    setDrag({ id: p.id, x: p.x, y: p.y });
  };
  const moveP = (e: RPE) => {
    const s = start.current; if (!s || !drag || !deskRef.current) return;
    const k = m.desk.width / deskRef.current.clientWidth;
    const snap = (v: number) => (e.altKey ? v : Math.round(v * 10) / 10);
    s.moved = true;
    setDrag({ id: drag.id, x: snap(s.x + (e.clientX - s.px) * k), y: snap(s.y + (e.clientY - s.py) * k) });
  };
  const up = () => {
    const s = start.current; start.current = null;
    if (drag && s?.moved) update((d) => { const q = d.config.mailer.pieces.find((x) => x.id === drag.id); if (q) { q.x = drag.x; q.y = drag.y; } });
    setDrag(null);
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
      setSel(p.id);
      toast("Added at 200 dpi. Set the true size in inches below.");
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
  const movePiece = (d: number) => {
    const to = si + d; if (si < 0 || to < 0 || to >= m.pieces.length) return;
    update((x) => { const a = x.config.mailer.pieces; const [p] = a.splice(si, 1); a.splice(to, 0, p); });
  };
  const H = m.desk.height, W = m.desk.width;

  return <>
    <Head title="Printed mailer">The pieces as they land on the desk. The order below is the reading order for screen readers and the zoom viewer.</Head>
    <div className="ed-body">
      <Section title="Mailer view" right={<Toggle path="mailer.enabled" label="Show" />}>
        {!m.enabled && <p className="muted" style={{ margin: 0 }}>Off: the page opens straight on the stories.</p>}
        {m.enabled && <>
          <Text path="mailer.title" label="Title" hint="The lockup above the pieces." />
          <More id="mailer-view" note="Scan note, open button, logo splash" paths={["mailer.scanNote", "mailer.scanNoteColor", "mailer.openLabel", "mailer.splash"]}>
            <div className="grid2">
              <Text path="mailer.scanNote" label="Scan note" hint="Handwritten, next to the QR code." />
              <ColorField path="mailer.scanNoteColor" label="Note color" />
            </div>
            <div className="grid2">
              <Text path="mailer.openLabel" label="Open button" />
              <Toggle path="mailer.splash" label="Logo splash" desc="The client’s logo while the pieces load: the white logo on the primary color, or the color logo on white." />
            </div>
          </More>
        </>}
      </Section>

      {m.enabled && <Section title="Desk" right={<div className="row" style={{ gap: 6 }}>
        <button className="btn sm" onClick={() => pdfIn.current?.click()}>{Icon.upload}Import print PDF</button>
        <button className="btn sm" onClick={() => artIn.current?.click()}>{Icon.image}Add art</button>
        {m.pieces.some((p) => p.text?.trim()) && <button className="btn sm" onClick={() => autofill("mailer")}>{Icon.wand}Find campaign copy</button>}
      </div>}>
        <input ref={pdfIn} type="file" accept="application/pdf" hidden onChange={(e) => { importPdf(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={artIn} type="file" accept="image/*" hidden onChange={(e) => { addArt(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={replaceIn} type="file" accept="image/*" hidden onChange={(e) => { replaceArt(e.target.files?.[0]); e.target.value = ""; }} />
        <Issues path="mailer.pieces" />
        <div ref={deskRef} className="desk" style={{ aspectRatio: `${W} / ${H}`, background: c.brand.colors.desk }}
          onPointerMove={moveP} onPointerUp={up} onPointerCancel={up} onPointerDown={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
          {grid && <div className="grid" style={{ backgroundSize: `${100 / W}% ${100 / H}%` }} />}
          {m.pieces.map((p) => {
            const pos = drag?.id === p.id ? drag : p;
            return (
              <div key={p.id} className={`pz${p.id === sel ? " sel" : ""}`} title={p.name}
                style={{ left: `${(pos.x / W) * 100}%`, top: `${(pos.y / H) * 100}%`, width: `${(p.w * m.desk.pieceScale / W) * 100}%`, height: `${(p.h * m.desk.pieceScale / H) * 100}%`, transform: `rotate(${p.rot}deg)`, zIndex: p.z }}
                onPointerDown={(e) => down(e, p)}>
                <img src={fileUrl(slug, p.img)} alt="" draggable={false} />
                {p.qr && <span className="qrm" style={{ left: `${p.qr.left}%`, top: `${p.qr.top}%`, width: `${p.qr.width}%`, height: `${p.qr.height}%` }} />}
              </div>
            );
          })}
          {!m.pieces.length && <div className="pv-center muted" style={{ textAlign: "center" }}>Import the print PDF: each page becomes a piece at its trim size.</div>}
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <small className="muted">{W}″ × {H}″ desk. Drag to place; positions snap to 0.1″ (hold ⌥ for free).</small>
          <span className="spacer" />
          <Toggle label="Inch grid" checked={grid} onChange={setGrid} />
          <button className="btn sm" disabled={!m.pieces.length} onClick={() => update((d) => autoArrange(d.config.mailer.pieces, W, H))}>Auto-arrange</button>
        </div>
        <More id="mailer-desk" note="Desk size, piece scale" paths={["mailer.desk"]}>
          <div className="grid3">
            <Num path="mailer.desk.width" label="Desk width" step={0.1} suffix="in" />
            <Num path="mailer.desk.height" label="Desk height" step={0.1} suffix="in" />
            <Num path="mailer.desk.pieceScale" label="Piece scale" step={0.01} />
          </div>
        </More>
      </Section>}

      {m.enabled && m.pieces.length > 0 && <Section title="Pieces">
        <div className="plist">
          {m.pieces.map((p, i) => (
            <button key={p.id} className="pli" aria-current={p.id === sel} onClick={() => setSel(p.id)}>
              <img src={fileUrl(slug, p.img)} alt="" />
              <b>{i + 1}. {p.name || "Untitled"}</b>
              {p.qr && <span className="chip">QR</span>}
              {!p.alt.trim() && <span className="chip warn">No alt</span>}
              <small>{GROUPS[p.group]?.[0] ?? p.group} · {p.w}×{p.h}″</small>
            </button>
          ))}
        </div>
      </Section>}

      {m.enabled && piece && <Section title={piece.name || "Piece"} path={`mailer.pieces.${si}`} right={<div className="row" style={{ gap: 2 }}>
        <button className="btn sm icon ghost" aria-label="Earlier in reading order" disabled={!si} onClick={() => movePiece(-1)}>{Icon.up}</button>
        <button className="btn sm icon ghost" aria-label="Later in reading order" disabled={si === m.pieces.length - 1} onClick={() => movePiece(1)}>{Icon.down}</button>
        <button className="btn sm icon ghost danger" aria-label="Delete piece" onClick={() => { update((d) => { d.config.mailer.pieces.splice(si, 1); }); setSel(null); }}>{Icon.trash}</button>
      </div>}>
        <Text path={P + ".name"} label="Name" hint="Shown as the caption: “Name · size”." />
        <Text path={P + ".alt"} label="Alt text" multiline rows={3} hint="Describe the printed copy, as a reader would hear it." />
        <Field label="QR hotspot" hint="Mark where the code is printed; tapping it opens the stories.">
          <div className="row">
            <button className="btn sm" onClick={() => setQrFor(si)}>{Icon.qr}{piece.qr ? "Adjust hotspot" : "Mark the QR code"}</button>
            {piece.qr && <button className="btn sm ghost" onClick={() => update((d) => { d.config.mailer.pieces[si].qr = null; })}>Clear</button>}
            {piece.qr && <span className="muted mono">{piece.qr.left.toFixed(1)}%, {piece.qr.top.toFixed(1)}%</span>}
          </div>
        </Field>
        <div className="row">
          <button className="btn sm" onClick={() => replaceIn.current?.click()}>{Icon.upload}Replace art</button>
          <span className="muted">{piece.pxW}×{piece.pxH}px{piece.imgSource ? " · QR placed" : ""}</span>
        </div>
        <More id="mailer-piece" note="Size, position, tilt, lay-down order"
          paths={["w", "h", "x", "y", "z", "rot", "rotMobile", "zoomWidth", "group", "order"].map((k) => P + "." + k)}>
          <div className="grid2">
            <Num path={P + ".w"} label="Width" step={0.01} suffix="in" />
            <Num path={P + ".h"} label="Height" step={0.01} suffix="in" />
          </div>
          <div className="grid3">
            <Num path={P + ".x"} label="X" step={0.1} suffix="in" />
            <Num path={P + ".y"} label="Y" step={0.1} suffix="in" />
            <Num path={P + ".z"} label="Layer" />
          </div>
          <div className="grid3">
            <Num path={P + ".rot"} label="Tilt" step={0.1} suffix="°" />
            <Num path={P + ".rotMobile"} label="Phone tilt" step={0.1} suffix="°" />
            <Num path={P + ".zoomWidth"} label="Zoom width" step={10} suffix="px" />
          </div>
          <div className="grid2">
            <Field label="Lay-down group" hint="Groups land one after another.">
              <select className="sel" value={piece.group} onChange={(e) => update((d) => { d.config.mailer.pieces[si].group = Number(e.target.value); })}>
                {GROUPS.map((g, i) => <option key={i} value={i}>{g}</option>)}
              </select>
            </Field>
            <Num path={P + ".order"} label="Order in group" hint="+90 ms each." />
          </div>
        </More>
      </Section>}
    </div>

    {pdf && <PdfModal state={pdf} onClose={() => setPdf(null)} onAdd={(chosen) => {
      setPdf(null);
      addPdfPages(ed, pdf.pages || [], chosen);
    }} />}
    {qrFor != null && m.pieces[qrFor] && <QrSpotModal piece={m.pieces[qrFor]} src={fileUrl(slug, m.pieces[qrFor].imgSource || m.pieces[qrFor].img)} onClose={() => setQrFor(null)}
      onSave={(spot) => { update((d) => { d.config.mailer.pieces[qrFor].qr = spot; }); setQrFor(null); }} />}
  </>;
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
        <p className="muted" style={{ margin: 0 }}>Each page is cropped to its trim box and rendered at 300 dpi. Names are guessed from the printed text; rename them the way the print team does. Alt text comes from each page’s copy, and printed QR codes are found automatically.</p>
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
