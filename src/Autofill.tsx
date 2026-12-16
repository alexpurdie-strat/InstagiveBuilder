/* Autofill: start a campaign from what the client already has. The website gives the brand basics, the print PDF
   gives the copy, amounts and appeal code, and the story files give titles, credits and captions.
   Nothing is written without review here, and every value applied is counted as unchecked until someone edits it
   or accepts the list. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { PdfPage, PdfResult, SiteLogo, SiteScan } from "../shared/api.ts";
import { contrast } from "../shared/color.ts";
import {
  altFromText, guessOrg, guessPieceName, paragraphs, parseTranscript, scanMailer, titleIdeas, type MailerFindings,
} from "../shared/extract.ts";
import { blankConfig, blankStory, type AssetInfo, type Config, type FilledMarks, type Project, type QrSpot, type Story } from "../shared/schema.ts";
import { api, fileUrl, waitJob } from "./api.ts";
import { Icon, JobView, Modal } from "./fields.tsx";
import { getIn, setIn, useEd } from "./store.ts";
import { autoArrange, newPiece } from "./editors/Mailer.tsx";
import { processVideo, transcribeStory } from "./editors/Story.tsx";

export type AutofillTab = "website" | "mailer" | "stories";
type From = FilledMarks[string];

/* A value counts as unset when it's empty, still the blank-campaign default, a [placeholder] or an example.org link */
export function isUnset(p: Project, path: string): boolean {
  const cur = getIn(p.config, path);
  if (cur == null || cur === "" || (Array.isArray(cur) && !cur.length)) return true;
  const s = JSON.stringify(cur);
  if (/example\.(org|com|github\.io)|\[[^\]"]+\]/.test(s)) return true;
  return s === JSON.stringify(getIn(blankConfig(p.name), path));
}

interface Row { key: string; label: string; value: ReactNode; paths: string[]; apply: (c: Config) => void; replaces?: string }

function Review({ rows, off, setOff }: { rows: Row[]; off: Record<string, boolean>; setOff: (f: (o: Record<string, boolean>) => Record<string, boolean>) => void }) {
  return (
    <div className="af-rows">
      {rows.map((r) => (
        <label key={r.key} className={`af-row${off[r.key] ? " off" : ""}`}>
          <input type="checkbox" checked={!off[r.key]} onChange={(e) => setOff((o) => ({ ...o, [r.key]: !e.target.checked }))} />
          <span className="af-k">{r.label}</span>
          <span className="af-v">{r.value}{r.replaces && <small>Replaces “{r.replaces}”</small>}</span>
        </label>
      ))}
    </div>
  );
}

function useApply(from: From) {
  const { update, toast } = useEd();
  return (rows: Row[], off: Record<string, boolean>) => {
    const on = rows.filter((r) => !off[r.key]);
    if (!on.length) return 0;
    update((d) => {
      d.filled = { ...(d.filled || {}) };
      for (const r of on) { r.apply(d.config); for (const p of r.paths) d.filled[p] = from; }
    });
    toast(`${on.length} ${on.length === 1 ? "value" : "values"} filled from the ${from}.`);
    return on.length;
  };
}
const replaces = (p: Project, path: string) => {
  if (isUnset(p, path)) return undefined;
  if (fromPrint(p, path)) return "the one read off the print art";
  const v = getIn(p.config, path);
  return typeof v === "string" ? v.replace(/<[^>]+>/g, "").slice(0, 60) : Array.isArray(v) ? v.join(", ").slice(0, 60) : String(v);
};
const defaultsOff = (p: Project, rows: Row[]) => Object.fromEntries(rows.map((r) => [r.key, !r.paths.some((x) => isUnset(p, x) || fromPrint(p, x))]));

/* ---------- website ---------- */

const ROLE_LABEL: Record<string, string> = { logoColor: "Color logo", mark: "Compact mark", logoWhite: "White logo" };
const ROLE_PATH: Record<string, string> = { logoColor: "brand.logoColor", mark: "brand.mark", logoWhite: "brand.logoWhite" };

function WebsiteTab({ startUrl, done }: { startUrl?: string; done: () => void }) {
  const { project, slug } = useEd();
  const c = project.config;
  const [url, setUrl] = useState(startUrl || (/example\./.test(c.org.siteUrl) ? "" : c.org.siteUrl));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [scan, setScan] = useState<SiteScan | null>(null);
  const [roles, setRoles] = useState<Record<string, SiteLogo["suggest"]>>({});
  const [primary, setPrimary] = useState<string | null>(null);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const apply = useApply("website");

  const go = async () => {
    if (!url.trim()) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.scanSite(slug, { url: url.trim() });
      setScan(r);
      setRoles(Object.fromEntries(r.logos.map((l) => [l.file, l.suggest])));
      setPrimary(r.colors[0]?.hex ?? null);
      setOff({});
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  useEffect(() => { if (startUrl) go(); }, []);

  const rows = useMemo<Row[]>(() => {
    if (!scan || scan.blocked) return [];
    const out: Row[] = [];
    const add = (key: string, label: string, path: string, value: any, show: ReactNode = String(value)) =>
      out.push({ key, label, value: show, paths: [path], apply: (cfg) => { setPath(cfg, path, value); }, replaces: replaces(project, path) });
    if (scan.name) add("name", "Name", "org.name", scan.name);
    if (scan.shortName) add("short", "Short name", "org.shortName", scan.shortName);
    try { add("site", "Website", "org.siteUrl", new URL(scan.url).origin + "/"); } catch { /* bad URL */ }
    for (const role of ["logoColor", "mark", "logoWhite"] as const) {
      const l = scan.logos.find((x) => roles[x.file] === role);
      if (l) add(role, ROLE_LABEL[role], ROLE_PATH[role], l.file, <LogoThumb file={l.file} dark={role !== "logoColor" || l.light} />);
    }
    if (primary) {
      const ratio = contrast("#FFFFFF", primary);
      add("primary", "Primary color", "brand.colors.primary", primary,
        <span className="row"><i className="sw" style={{ background: primary }} />{primary}<small>White text {ratio.toFixed(1)}:1{ratio < 4.5 ? ", under 4.5:1" : ""}</small></span>);
    }
    if (scan.fonts.body) add("fbody", "Typeface", "brand.fonts.body", scan.fonts.body.use, scan.fonts.body.google ? scan.fonts.body.use : `${scan.fonts.body.use} (for ${scan.fonts.body.name})`);
    if (scan.fonts.title && scan.fonts.title.use !== scan.fonts.body?.use)
      add("ftitle", "Mailer title", "brand.fonts.mailerTitle", scan.fonts.title.use, scan.fonts.title.google ? scan.fonts.title.use : `${scan.fonts.title.use} (for ${scan.fonts.title.name})`);
    const link = (k: string) => scan.links.find((l) => l.kind === k);
    const donate = link("donate");
    if (donate) add("pay", "Payment page", "payment.url", donate.url, <span className="mono">{donate.url}</span>);
    const footer = ([["contact", /contact/i], ["ways", /ways|other/i], ["policy", /terms|polic|privacy/i]] as const)
      .map(([k, re]) => ({ l: link(k), re })).filter((x) => x.l);
    if (footer.length) out.push({
      key: "links", label: "Footer links", paths: ["donate.links"], replaces: undefined,
      value: <span className="stack">{footer.map((x) => <span key={x.l!.url} className="mono">{x.l!.label}: {x.l!.url}</span>)}</span>,
      apply: (cfg) => {
        for (const x of footer) {
          const hit = cfg.donate.links.find((l) => x.re.test(l.label));
          if (hit) hit.url = x.l!.url; else cfg.donate.links.push({ label: x.l!.label, url: x.l!.url });
        }
      },
    });
    const faq = link("faq"), contact = link("contact");
    if (faq || contact) out.push({
      key: "help", label: "Help questions", paths: ["donate.help"],
      value: <span className="stack">{faq && <span className="mono">Questions: {faq.url}</span>}{contact && <span className="mono">Report a problem: {contact.url}</span>}</span>,
      apply: (cfg) => {
        for (const h of cfg.donate.help) {
          if (/problem|contact/i.test(h.label) && contact) h.url = contact.url;
          else if (faq && /example\./.test(h.url)) h.url = faq.url;
        }
      },
    });
    return out;
  }, [scan, roles, primary, project]);
  useEffect(() => { setOff(defaultsOff(project, rows)); }, [scan]);

  return <>
    <div className="row" style={{ gap: 8 }}>
      <input className="inp mono" style={{ flex: 1 }} placeholder="https://client.org" aria-label="Client website" value={url}
        onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
      <button className="btn primary" disabled={busy || !url.trim()} onClick={() => go()}>{busy ? "Reading the site…" : scan ? "Scan again" : "Scan the site"}</button>
    </div>
    {err && <div className="issue error">{Icon.warn}<span>{err}</span></div>}
    {scan?.blocked && <div className="issue warn">{Icon.warn}<span>{scan.blocked}</span></div>}
    {scan && !scan.blocked && <>
      {scan.logos.length > 0 && <>
        <h4 className="af-h">Logos found</h4>
        <div className="af-logos">
          {scan.logos.map((l) => (
            <div key={l.file} className="af-logo">
              <LogoThumb file={l.file} dark={l.light} />
              <small>{l.w}×{l.h} · {l.from}</small>
              <select className="sel" value={roles[l.file] || ""} aria-label={`Use for`} onChange={(e) => {
                const v = (e.target.value || null) as SiteLogo["suggest"];
                setRoles((r) => Object.fromEntries(Object.entries({ ...r, [l.file]: v }).map(([k, x]) => [k, k !== l.file && x === v ? null : x])));
              }}>
                <option value="">Don’t use</option>
                <option value="logoColor">Color logo</option>
                <option value="mark">Compact mark</option>
                <option value="logoWhite">White logo</option>
              </select>
            </div>
          ))}
        </div>
      </>}
      {scan.colors.length > 0 && <>
        <h4 className="af-h">Brand colors</h4>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {scan.colors.map((col) => (
            <button key={col.hex} className={`af-sw${primary === col.hex ? " on" : ""}`} onClick={() => setPrimary(col.hex)} title={`Found in ${col.from.join(", ")}`}>
              <i style={{ background: col.hex }} />{col.hex}
            </button>
          ))}
        </div>
      </>}
      <h4 className="af-h">Apply to this campaign</h4>
      <Review rows={rows} off={off} setOff={setOff} />
      {scan.notes.map((n) => <div key={n} className="issue info">{Icon.info}<span>{n}</span></div>)}
      <div className="row"><span className="spacer" /><button className="btn primary" disabled={!rows.some((r) => !off[r.key])} onClick={() => { if (apply(rows, off)) done(); }}>
        Apply {rows.filter((r) => !off[r.key]).length} values</button></div>
    </>}
  </>;
}

function LogoThumb({ file, dark }: { file: string; dark?: boolean }) {
  const { slug } = useEd();
  return <span className={`af-thumb${dark ? " dark" : ""}`}><img src={fileUrl(slug, file)} alt="" /></span>;
}

export function setPath(cfg: any, path: string, v: any) {
  const ks = path.split(".");
  let o = cfg;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
  o[ks[ks.length - 1]] = v;
}

/* ---------- mailer PDF ---------- */

async function findQr(url: string): Promise<QrSpot | null> {
  const BD = (window as any).BarcodeDetector;
  if (!BD) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const [code] = await new BD({ formats: ["qr_code"] }).detect(img);
    if (!code) return null;
    const b = code.boundingBox, W = img.naturalWidth, H = img.naturalHeight, pad = Math.max(b.width, b.height) * 0.06;
    return { left: ((b.x - pad) / W) * 100, top: ((b.y - pad) / H) * 100, width: ((b.width + pad * 2) / W) * 100, height: ((b.height + pad * 2) / H) * 100 };
  } catch { return null; }
}

/* Add every page as a piece: named by what it looks like, alt text from its printed copy, QR hotspots found */
export async function addPdfPages(ed: ReturnType<typeof useEd>, pages: PdfPage[], chosen?: { page: PdfPage; name: string; group: number }[]) {
  const picks = chosen ?? pages.map((p) => {
    const name = guessPieceName(p.text, p.w, p.h, p.page);
    return { page: p, name, group: name === "Envelope" ? 0 : name === "Letter" || name === "Note" ? 1 : 2 };
  });
  const spots = await Promise.all(picks.map((c) => findQr(fileUrl(ed.slug, c.page.img))));
  let marked = 0, qrs = 0;
  ed.update((d) => {
    const base = d.config.mailer.pieces.length;
    d.filled = { ...(d.filled || {}) };
    picks.forEach((c, i) => {
      const piece = newPiece(c.page.img, c.page.pxW, c.page.pxH, c.page.w, c.page.h, base + i, c.name, c.group);
      piece.text = c.page.text;
      if (c.page.text.trim()) { piece.alt = altFromText(c.page.text); d.filled![`mailer.pieces.${base + i}.alt`] = "mailer"; marked++; }
      if (spots[i]) { piece.qr = spots[i]; qrs++; }
      d.config.mailer.pieces.push(piece);
    });
    if (!base) autoArrange(d.config.mailer.pieces, d.config.mailer.desk.width, d.config.mailer.desk.height);
  });
  ed.toast(`${picks.length} pieces added${marked ? `, ${marked} with alt text from the printed copy` : ""}${qrs ? `, ${qrs} QR ${qrs === 1 ? "code" : "codes"} found` : ""}.`);
}

type Ed = ReturnType<typeof useEd>;

/* Upload a print PDF, split it into page images with their printed text, and add every page to the desk.
   `source` is the uploaded PDF, for reading the brand off it. */
export async function importMailerPdf(ed: Ed, file: File, onJob: (j: any) => void): Promise<{ pages: PdfPage[]; source: string }> {
  onJob({ steps: [{ label: "Uploading", status: "running" }], progress: 0, status: "running" });
  const { asset } = await api.upload(ed.slug, file, "uploads");
  const r = await api.pdf(ed.slug, { source: asset.path });
  const fin = await waitJob<PdfResult>(r.job.id, onJob);
  await addPdfPages(ed, fin.result!.pages);
  return { pages: fin.result!.pages, source: asset.path };
}

/* ---------- brand from the files ---------- */

const LOGO = /\.(png|svg|jpe?g|webp)$/i;
export const isLogoFile = (f: File) => LOGO.test(f.name) || (f.type.startsWith("image/") && !/gif|heic|tiff/i.test(f.type));
/* A logo cropped from the print art, or a color read off it: a guess, so a logo file or the website replaces it */
export const fromPrint = (p: Project, path: string) =>
  path.startsWith("brand.") && (p.filled?.[path] === "mailer" || String(getIn(p.config, path) || "").startsWith("uploads/print/"));
const open = (p: Project, path: string) => isUnset(p, path) || fromPrint(p, path);
const holdsWhite = (hex: string) => contrast(hex, "#ffffff") >= 3;

/* The logo and main color, read off the print art. They fill only what's still empty. */
export async function brandFromPdf(ed: Ed, source: string, org?: string | null): Promise<string[]> {
  const b = await api.pdfBrand(ed.slug, { source, org: org || undefined });
  const got: string[] = [];
  if (b.logo) ed.patchQuiet((p) => { p.assets[b.logo!.asset.path] = b.logo!.asset; });
  if (!b.logo && !b.primary) return got;
  ed.update((d) => {
    d.filled = { ...(d.filled || {}) };
    if (b.logo && isUnset(d, "brand.logoColor")) { d.config.brand.logoColor = b.logo.file; d.filled["brand.logoColor"] = "mailer"; got.push("logo"); }
    if (b.primary && isUnset(d, "brand.colors.primary")) { d.config.brand.colors.primary = b.primary; d.filled["brand.colors.primary"] = "mailer"; got.push("main color"); }
  });
  return got;
}

const SLOT: Record<string, [path: string, label: string]> = {
  logoColor: ["brand.logoColor", "color logo"], mark: ["brand.mark", "compact mark"], logoWhite: ["brand.logoWhite", "white logo"],
};
/* Logo files dropped with the campaign's files: each goes to the slot it fits (color logo, compact mark, white
   logo), and the color logo's own color becomes the main color. They replace anything guessed from the print. */
export async function addLogoFiles(ed: Ed, files: File[]): Promise<string[]> {
  const up: AssetInfo[] = [];
  for (const f of files) up.push((await api.upload(ed.slug, f, "assets/brand")).asset);
  ed.patchQuiet((p) => { for (const a of up) p.assets[a.path] = a; });
  const { logos } = await api.logoInfo(ed.slug, up.map((a) => a.path));
  const got: string[] = [];
  ed.update((d) => {
    d.filled = { ...(d.filled || {}) };
    for (const l of logos) {
      const slot = l.suggest && SLOT[l.suggest];
      if (!slot || !open(d, slot[0])) continue;
      setIn(d.config, slot[0], l.file); d.filled[slot[0]] = "logo file"; got.push(slot[1]);
      const color = l.suggest === "logoColor" ? l.colors.find(holdsWhite) : undefined;
      if (color && open(d, "brand.colors.primary")) { d.config.brand.colors.primary = color; d.filled["brand.colors.primary"] = "logo file"; got.push("main color"); }
    }
  });
  return got;
}

/* What the mailer's copy can fill in. pick chooses among headline, body and appeal-code candidates. */
export interface Fill {
  key: string; label: string; paths: string[]; apply: (c: Config) => void;
  text: string; options?: string[]; at?: number; pick?: "head" | "body" | "code"; note?: string; mono?: boolean; offByDefault?: boolean;
}
const money = (n: number) => "$" + n.toLocaleString("en-US");
export function mailerFills(f: MailerFindings, pick = { head: 0, body: 0, code: 0 }): Fill[] {
  const out: Fill[] = [];
  const heads = [...f.headlines];
  if (f.goal && f.deadline) heads.unshift(`Help us raise <em>${money(f.goal)}</em> by ${f.deadline}.`);
  if (heads.length) {
    const at = Math.min(pick.head, heads.length - 1), h = heads[at];
    out.push({ key: "head", label: "Headline", paths: ["campaign.headline"], text: h, options: heads, at, pick: "head", apply: (c) => { c.campaign.headline = h; } });
  }
  if (f.bodies.length) {
    const at = Math.min(pick.body, f.bodies.length - 1), b = f.bodies[at];
    out.push({ key: "body", label: "Body", paths: ["campaign.body"], text: b, options: f.bodies, at, pick: "body", apply: (c) => { c.campaign.body = b; } });
  }
  if (f.amounts.length >= 3) out.push({ key: "amounts", label: "Gift amounts", paths: ["donate.amounts"],
    text: f.amounts.map(money).join(" · ") + (f.amounts.length < 6 ? ` (${f.amounts.length} of 6 in the grid)` : ""), apply: (c) => { c.donate.amounts = f.amounts; } });
  if (f.appealCodes.length) {
    const at = Math.min(pick.code, f.appealCodes.length - 1), code = f.appealCodes[at];
    out.push({ key: "code", label: "Appeal code", paths: ["campaign.appealCode"], text: code, mono: true, pick: "code",
      ...(f.appealCodes.length > 1 ? { options: f.appealCodes, at } : {}), apply: (c) => { c.campaign.appealCode = code; } });
  }
  if (f.match) out.push({ key: "match", label: "Match", paths: ["campaign.match.text", ...(f.matchGoal ? ["campaign.match.goal"] : [])],
    text: f.match, note: f.matchGoal ? `Match goal ${money(f.matchGoal)}` : undefined,
    apply: (c) => { c.campaign.match.enabled = true; c.campaign.match.text = f.match!; if (f.matchGoal) c.campaign.match.goal = f.matchGoal; } });
  if (f.replyLine) out.push({ key: "reply", label: "Give label", paths: ["cta.title"], text: f.replyLine, offByDefault: f.replyLine.length > 22,
    note: f.replyLine.length > 22 ? `${f.replyLine.length} characters; the button fits 22 on one line. Agree a shorter version with the client.` : undefined,
    apply: (c) => { c.cta.title = f.replyLine!; } });
  if (f.signer) out.push({ key: "signer", label: "Signer", paths: ["thanks.signoff"], text: `${f.signer.name}${f.signer.title ? `, ${f.signer.title}` : ""}`,
    apply: (c) => { c.thanks.signoff = [c.thanks.signoff[0] || "With thanks,", f.signer!.name, f.signer!.title ? `${f.signer!.title}, {org}` : c.thanks.signoff[2] || ""]; } });
  return out;
}

/* Apply the fills that would be ticked in the review: only into values still unset, tagged for a check */
export function applyFills(ed: Ed, fills: Fill[], from: From): number {
  let n = 0;
  ed.update((d) => {
    d.filled = { ...(d.filled || {}) };
    for (const x of fills) {
      if (x.offByDefault || !x.paths.some((p) => isUnset(d, p))) continue;
      x.apply(d.config); n++;
      for (const p of x.paths) d.filled[p] = from;
    }
  });
  return n;
}

function MailerTab({ done }: { done: () => void }) {
  const ed = useEd();
  const { project, slug } = ed;
  const c = project.config;
  const [job, setJob] = useState<any>(null);
  const [pages, setPages] = useState<PdfPage[] | null>(null);
  const [drag, setDrag] = useState(false);
  const [pick, setPick] = useState<{ head: number; body: number; code: number }>({ head: 0, body: 0, code: 0 });
  const [off, setOff] = useState<Record<string, boolean>>({});
  const apply = useApply("mailer");

  const source = pages ?? c.mailer.pieces.filter((p) => p.text?.trim()).map((p) => ({ text: p.text!, heads: [] as string[] }));
  const f: MailerFindings | null = useMemo(() => {
    if (!source.length) return null;
    const r = scanMailer(source);
    if (!r.headlines.length) r.headlines = source.map((s) => paragraphs(s.text)[0] || "").filter((h) => h.length >= 12 && h.length <= 90).slice(0, 3);
    return r;
  }, [pages, c.mailer.pieces]);

  const importPdf = async (file?: File) => {
    if (!file) return;
    try {
      const got = await importMailerPdf(ed, file, setJob);
      setJob(null);
      setPages(got.pages);
      brandFromPdf(ed, got.source, guessOrg(got.pages.map((p) => p.text))).then((b) => { if (b.length) ed.toast(`The ${b.join(" and ")} came from the print art. Check ${b.length > 1 ? "them" : "it"} on the Details page.`); }).catch(() => {});
    } catch (e: any) { setJob((j: any) => ({ ...(j || {}), status: "error", steps: j?.steps || [], error: e.message })); }
  };

  const fills = useMemo(() => (f ? mailerFills(f, pick) : []), [f, pick]);
  const rows = useMemo<Row[]>(() => fills.map((x) => ({
    key: x.key, label: x.label, paths: x.paths, apply: x.apply, replaces: replaces(project, x.paths[0]),
    value: x.options ? <Choice items={x.options} at={x.at!} mono={x.mono} set={(i) => setPick((p) => ({ ...p, [x.pick!]: i }))} />
      : <>{x.mono ? <span className="mono">{x.text}</span> : x.text}{x.note ? <small>{x.note}</small> : null}</>,
  })), [fills, project]);
  useEffect(() => { setOff({ ...defaultsOff(project, rows), ...Object.fromEntries(fills.filter((x) => x.offByDefault).map((x) => [x.key, true])) }); }, [f]);

  return <>
    {!f && !job && <div className={`af-drop${drag ? " on" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); importPdf([...e.dataTransfer.files].find((x) => /pdf$/i.test(x.type) || /\.pdf$/i.test(x.name))); }}>
      {Icon.upload}<b>Drop the print PDF</b>
      <span className="muted">Every page becomes a piece on the desk, with alt text from its printed copy. Then the headline, ask amounts, appeal code, match and signer are pulled out for review.</span>
      <label className="btn sm">Choose PDF<input type="file" accept="application/pdf" hidden onChange={(e) => { importPdf(e.target.files?.[0]); e.target.value = ""; }} /></label>
    </div>}
    {job && <JobView job={job} />}
    {f && <>
      {!pages && <p className="muted" style={{ margin: 0 }}>Read from the printed text of {source.length} {source.length === 1 ? "piece" : "pieces"} already on the desk.</p>}
      {rows.length ? <Review rows={rows} off={off} setOff={setOff} /> : <div className="issue info">{Icon.info}<span>The PDF’s text didn’t include a headline, amounts or an appeal code. If the type is outlined, ask print production for a version with live text.</span></div>}
      {f.deadline && !f.goal && <div className="issue info">{Icon.info}<span>The mailer gives a deadline of {f.deadline} but no goal, so the headline needs one from the client.</span></div>}
      {f.url && <div className="issue info">{Icon.info}<span>The mailer prints <span className="mono">{f.url}</span>. Check that it matches where this page will be published, or that it redirects there.</span></div>}
      <div className="row"><span className="spacer" /><button className="btn primary" disabled={!rows.some((r) => !off[r.key])} onClick={() => { if (apply(rows, off)) done(); }}>
        Apply {rows.filter((r) => !off[r.key]).length} values</button></div>
    </>}
  </>;
}

function Choice({ items, at, set, mono }: { items: string[]; at: number; set: (i: number) => void; mono?: boolean }) {
  return (
    <span className="stack af-choice">
      {items.map((t, i) => (
        <span key={i} className={`af-opt${i === at ? " on" : ""}${mono ? " mono" : ""}`} role="radio" aria-checked={i === at} tabIndex={0}
          onClick={(e) => { e.preventDefault(); set(i); }} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), set(i))}>
          {t.replace(/<\/?em>/g, "")}
        </span>
      ))}
    </span>
  );
}

/* ---------- stories ---------- */

const VIDEO = /\.(mp4|mov|m4v|webm)$/i, SCRIPT = /\.(srt|vtt|txt)$/i;
const stem = (n: string) => n.replace(/\.[^.]+$/, "").toLowerCase().replace(/[-_\s]+(transcript|captions|subs|script)$/, "");
const isPlaceholderText = (s: string) => !s.trim() || /^\[[^\]]*\]$/.test(s.trim()) || /^Story \d+$/.test(s.trim());

export const isVideoFile = (f: File) => VIDEO.test(f.name) || f.type.startsWith("video/");
export const isScriptFile = (f: File) => SCRIPT.test(f.name);

/* Videos fill the placeholder stories in order; a transcript goes with the video of the same name, or stands alone */
export function planStories(stories: Story[], files: File[]) {
  const videos = files.filter(isVideoFile), scripts = files.filter(isScriptFile);
  const free = stories.map((s, i) => ({ s, i })).filter((x) => !x.s.video && !x.s.source);
  const out: { video?: File; script?: File; idx: number | null }[] = [];
  let k = 0;
  for (const v of videos) out.push({ video: v, script: scripts.find((t) => stem(t.name) === stem(v.name)), idx: free[k++]?.i ?? null });
  for (const t of scripts.filter((t) => !videos.some((v) => stem(v.name) === stem(t.name)))) out.push({ script: t, idx: free[k++]?.i ?? null });
  return out;
}

/* Put story files into a story set: labels from file names, title ideas and credits from transcripts, then
   upload and process each video. Returns how many stories were filled and how many videos are processing. */
export async function addStoryFiles(ed: Ed, files: File[], setIdx = 0, onStatus?: (s: string | null) => void): Promise<{ stories: number; videos: number }> {
  const plan = planStories(ed.project.config.storySets[setIdx].stories, files);
  onStatus?.("Reading files…");
  const marks: [string, From][] = [];
  const work: { id: string; video: File }[] = [];
  const parsed = await Promise.all(plan.map(async (p) => (p.script ? await p.script.text() : "")));
  ed.update((d) => {
    const stories = d.config.storySets[setIdx].stories;
    plan.forEach((p, n) => {
      let i = p.idx;
      if (i == null) { stories.push({ ...blankStory(stories.length + 1) }); i = stories.length - 1; }
      const s = stories[i], P = `storySets.${setIdx}.stories.${i}`;
      /* The circle and header labels aren't filled here: they follow the title (storyLabels) */
      const raw = parsed[n];
      if (raw) {
        const t = parseTranscript(raw, { durMs: p.video ? undefined : s.dur, titleMs: s.lead && !isPlaceholderText(s.lead) ? 5200 : 4200 });
        s.transcript = raw;
        const idea = titleIdeas(t.text)[0];
        if (idea && isPlaceholderText(s.name.replace(/<[^>]+>/g, ""))) {
          s.lead = idea.lead; s.name = idea.name;
          marks.push([P + ".lead", "transcript"], [P + ".name", "transcript"]);
        }
        if (t.speaker && isPlaceholderText(s.meta)) { s.meta = t.speaker; marks.push([P + ".meta", "transcript"]); }
        /* Placeholders run the script as captions. Videos don't get them here: footage often has captions burned in,
           and the page hides the title card when the first caption appears. The story's transcript panel adds them on purpose. */
        if (!p.video) {
          s.captions = t.captions; s.dur = t.durMs;
          if (s.placeholder && isPlaceholderText(s.placeholder.audio) && t.speaker) s.placeholder.audio = t.speaker;
        }
      }
      if (p.video) work.push({ id: s.id, video: p.video });
    });
    d.filled = { ...(d.filled || {}) };
    for (const [path, from] of marks) d.filled[path] = from;
  });
  let n = 0;
  for (const w of work) {
    n++;
    onStatus?.(`Uploading video ${n} of ${work.length}…`);
    try {
      const { asset } = await api.upload(ed.slug, w.video, "uploads");
      processVideo(ed, w.id, asset.path, 0);
    } catch (e: any) { ed.toast(`${w.video.name}: ${e.message}`); }
  }
  onStatus?.(null);
  return { stories: plan.length, videos: work.length };
}

function StoriesTab({ done }: { done: () => void }) {
  const ed = useEd();
  const { project, slug, update, toast } = ed;
  const c = project.config;
  const [setIdx, setSetIdx] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const set = c.storySets[setIdx] || c.storySets[0];

  const videos = files.filter(isVideoFile);
  const scripts = files.filter(isScriptFile);
  const plan = useMemo(() => planStories(set.stories, files), [files, set]);
  const fits = set.stories.length + plan.filter((p) => p.idx == null).length <= 6;

  const run = async () => {
    const r = await addStoryFiles(ed, files, setIdx, setBusy);
    toast(r.videos ? `${r.videos} ${r.videos === 1 ? "video is" : "videos are"} processing. Titles and credits came from the transcripts.` : "Transcripts added. Titles and credits came from them.");
    done();
  };

  return <>
    {c.storySets.length > 1 && <div className="row" style={{ gap: 8 }}>
      <span className="muted">Add to</span>
      <select className="sel" style={{ width: "auto" }} value={setIdx} onChange={(e) => setSetIdx(Number(e.target.value))}>
        {c.storySets.map((s, i) => <option key={s.id} value={i}>{s.title}</option>)}
      </select>
    </div>}
    <div className={`af-drop${drag ? " on" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); setFiles((f) => [...f, ...[...e.dataTransfer.files].filter((x) => VIDEO.test(x.name) || SCRIPT.test(x.name) || x.type.startsWith("video/"))]); }}>
      {Icon.upload}<b>Drop the story videos and their transcripts</b>
      <span className="muted">Videos fill the placeholder stories in order. A transcript (SRT, VTT or text) with the same file name gives the story a title idea and its credit. For stories still in production, a transcript alone becomes the placeholder’s script.</span>
      <label className="btn sm">Choose files<input type="file" multiple accept="video/*,.mp4,.mov,.m4v,.srt,.vtt,.txt" hidden onChange={(e) => { const l = [...(e.target.files || [])]; setFiles((f) => [...f, ...l]); e.target.value = ""; }} /></label>
    </div>
    {plan.length > 0 && <div className="af-rows">
      {plan.map((p, i) => (
        <div key={i} className="af-row">
          <span className="af-k">{p.idx != null ? `Story ${p.idx + 1}` : "New story"}</span>
          <span className="af-v">{p.video ? p.video.name : "No video yet"}{p.script ? <small>Transcript: {p.script.name}</small> : null}</span>
        </div>
      ))}
    </div>}
    {!fits && <div className="issue error">{Icon.warn}<span>That makes more than 6 stories in “{set.title}”. Remove some files or add a story set.</span></div>}
    {videos.some((v) => !scripts.some((t) => stem(t.name) === stem(v.name))) && <div className="issue info">{Icon.info}<span>{ed.env?.whisper
      ? "Videos without a transcript file are transcribed on this computer after processing, for a title idea. Nothing is uploaded."
      : "Videos without a transcript file get no title idea. Install whisper.cpp (npm run setup:transcribe) to transcribe them on this computer."}</span></div>}
    {videos.some((v) => scripts.some((t) => stem(t.name) === stem(v.name))) &&
      <div className="issue info">{Icon.info}<span>On videos, transcripts give the title idea and credit and are kept with the story. Captions for clean footage are added from each story’s transcript panel.</span></div>}
    <div className="row">
      {files.length > 0 && <button className="btn ghost" onClick={() => setFiles([])}>Clear</button>}
      <span className="spacer" />
      {busy && <span className="muted">{busy}</span>}
      <button className="btn primary" disabled={!plan.length || !fits || !!busy} onClick={run}>Add {plan.length} {plan.length === 1 ? "story" : "stories"}</button>
    </div>
  </>;
}

/* ---------- transcript for one story ---------- */

export function TranscriptModal({ setIdx, idx, onClose }: { setIdx: number; idx: number; onClose: () => void }) {
  const ed = useEd();
  const { project, update, env } = ed;
  const [listening, setListening] = useState(false);
  const s = project.config.storySets[setIdx].stories[idx];
  const P = `storySets.${setIdx}.stories.${idx}`;
  const [raw, setRaw] = useState(s.transcript || "");
  const [asCaptions, setAsCaptions] = useState(!s.video);
  const t = useMemo(() => (raw.trim() ? parseTranscript(raw, { durMs: s.video ? s.dur : s.dur, titleMs: s.lead ? 5200 : 4200 }) : null), [raw]);
  const ideas = useMemo(() => (t ? titleIdeas(t.text) : []), [t]);
  const save = () => {
    if (!t) return onClose();
    update((d) => {
      const x = d.config.storySets[setIdx].stories[idx];
      x.transcript = raw;
      if (asCaptions) { x.captions = t.captions; if (!x.video) x.dur = Math.max(x.dur, t.durMs); }
    });
    onClose();
  };
  return (
    <Modal title="Transcript" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!t} onClick={save}>Save transcript{asCaptions && t ? ` and ${t.captions.length} captions` : ""}</button>
    </>}>
      <p className="muted" style={{ margin: 0 }}>{s.video && env?.whisper ? "Transcribe the video on this computer, or paste" : "Paste"} what’s said in the story, or open an SRT, VTT or text file. Times are kept; plain text is spread across the story after the title card. Check names and numbers against the recording.</p>
      {s.video && !env?.whisper && <div className="issue info">{Icon.info}<span>Automatic transcripts need whisper.cpp on this computer: <span className="mono">brew install whisper.cpp</span>, then <span className="mono">npm run setup:transcribe</span>.</span></div>}
      <textarea className="inp" rows={7} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Paste the transcript" />
      <div className="row">
        {s.video && env?.whisper && <button className="btn sm" disabled={listening} onClick={async () => {
          setListening(true);
          const srt = await transcribeStory(ed, s.id, s.video!, { force: true });
          if (srt) setRaw(srt);
          setListening(false);
        }}>{Icon.wand}{listening ? "Listening…" : raw.trim() ? "Transcribe again" : "Transcribe the video"}</button>}
        <label className="btn sm">Open file<input type="file" accept=".srt,.vtt,.txt,text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setRaw(await f.text()); e.target.value = ""; }} /></label>
        <label className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={asCaptions} onChange={(e) => setAsCaptions(e.target.checked)} />Use as captions{s.video ? " (only for clean footage, with no captions burned in)" : ""}</label>
      </div>
      {t && <p className="muted" style={{ margin: 0 }}>{t.captions.length} caption lines, {t.timed ? "timed from the file" : `spread over ${(t.durMs / 1000).toFixed(1)} s`}{t.speaker ? ` · speaker: ${t.speaker}` : ""}</p>}
      {t && asCaptions && t.captions[0] && t.captions[0][0] < 3000 && <div className="issue info">{Icon.info}<span>The first caption starts at {(t.captions[0][0] / 1000).toFixed(1)} s, and the title card hides when it appears. Leave the opening seconds uncaptioned if the title should stay up.</span></div>}
      {ideas.length > 0 && <>
        <h4 className="af-h">Title ideas from what’s said</h4>
        <div className="af-rows">
          {ideas.map((x) => (
            <div key={x.text} className="af-row">
              <span className="af-v"><span>{x.lead} <b className="af-em">{x.name}</b></span></span>
              <button className="btn sm" onClick={() => update((d) => {
                const y = d.config.storySets[setIdx].stories[idx];
                y.lead = x.lead; y.name = x.name;
                if (d.filled) { delete d.filled[P + ".lead"]; delete d.filled[P + ".name"]; }
              })}>Use</button>
            </div>
          ))}
        </div>
      </>}
      {t?.speaker && isPlaceholderText(s.meta) && <div className="row"><span className="muted">Credit line:</span><b>{t.speaker}</b>
        <button className="btn sm" onClick={() => update((d) => { d.config.storySets[setIdx].stories[idx].meta = t.speaker!; })}>Use</button></div>}
    </Modal>
  );
}

/* ---------- the panel ---------- */

export function AutofillModal({ tab: first = "website", startUrl, onClose }: { tab?: AutofillTab; startUrl?: string; onClose: () => void }) {
  const { project } = useEd();
  const [tab, setTab] = useState<AutofillTab>(first);
  const c = project.config;
  const hasMailer = c.mailer.pieces.some((p) => p.text?.trim());
  const videos = c.storySets.reduce((n, s) => n + s.stories.filter((x) => x.video || x.source).length, 0);
  const tabs: [AutofillTab, string, string][] = [
    ["website", "Client website", project.filled && Object.values(project.filled).includes("website") ? "Scanned" : "Logos, colors, type, links"],
    ["mailer", "Print PDF", hasMailer ? `${c.mailer.pieces.length} pieces` : "Copy, amounts, appeal code"],
    ["stories", "Story files", videos ? `${videos} videos` : "Videos and transcripts"],
  ];
  return (
    <Modal title="Autofill" onClose={onClose}>
      <p className="muted" style={{ margin: 0 }}>Start from what the client already has. Nothing is applied until you review it here, and you can change any of it afterwards.</p>
      <div className="af-tabs" role="tablist">
        {tabs.map(([id, label, sub]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}><b>{label}</b><small>{sub}</small></button>
        ))}
      </div>
      <div className="af-body">
        {tab === "website" && <WebsiteTab startUrl={startUrl} done={() => setTab("mailer")} />}
        {tab === "mailer" && <MailerTab done={() => setTab("stories")} />}
        {tab === "stories" && <StoriesTab done={onClose} />}
      </div>
    </Modal>
  );
}
