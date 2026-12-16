import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClientSummary, EnvInfo, ProjectSummary } from "../shared/api.ts";
import { resolvedConfig } from "../shared/color.ts";
import { stageOf, type Config, type QaRun, type StepId } from "../shared/schema.ts";
import { isPublishedUrl, stepForPath } from "../shared/validate.ts";
import { WEB, api, clientFileUrl, fileUrl, previewUrl } from "./api.ts";
import rkdMark from "./brand/rkd-mark.svg";
import { Editor } from "./editors/index.tsx";
import { Icon, revealField } from "./fields.tsx";
import { JourneyRail } from "./JourneyRail.tsx";
import { FitRunner } from "./FitRunner.tsx";
import { useClientFonts } from "./editors/Typeface.tsx";
import { Preview } from "./Preview.tsx";
import { Ctx, nav, useIssues, useProjectStore, type EditorCtx } from "./store.ts";
import { AutofillModal, type AutofillTab } from "./Autofill.tsx";
import { canClearWhite } from "../shared/whiteout.ts";
import { DitherFog } from "./DitherFog.tsx";
import { version } from "../package.json";
import { ACCEPT, Start, StartBlank, fileKind, fileSize, filesSummary, isPdfFile, isUsableFile, pendingClient, pendingFiles, pendingSite, provisionalName } from "./Start.tsx";

/* Hash routes: #/ (projects), #/new (a campaign's details, no files yet), #/p/<slug>/start (the details, read
   from its files) and #/p/<slug>/<step> */
function useHashRoute() {
  const read = () => {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const m = h.match(/^p\/([^/]+)(?:\/(.+))?$/);
    return m ? { slug: m[1], step: (m[2] || "brand") as StepId, fresh: false } : { slug: null, step: "brand" as StepId, fresh: h === "new" };
  };
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => setR(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return r;
}
/* `quiet` moves the address (and so the preview) without a new Back step: the editor uses it when someone starts
   working in another part of the page they're already on. */
const go = (slug: string | null, step?: StepId, quiet = false) => {
  const hash = slug ? `/p/${encodeURIComponent(slug)}/${step || "brand"}` : "/";
  if (quiet && slug && step) {
    nav.quiet = step;
    history.replaceState(null, "", "#" + hash);
    dispatchEvent(new HashChangeEvent("hashchange"));
  } else location.hash = hash;
};

export function App() {
  const { slug, step, fresh } = useHashRoute();
  const [env, setEnv] = useState<EnvInfo | null>(null);
  const [toastMsg, setToast] = useState<string | null>(null);
  const tTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toast = useCallback((m: string, ms = 4200) => {
    setToast(m); clearTimeout(tTimer.current); tTimer.current = setTimeout(() => setToast(null), ms);
  }, []);
  useEffect(() => { api.env().then(setEnv).catch(() => setEnv(null)); }, []);
  /* main.tsx reloads the page when a newer build has replaced this one's files; say why it happened */
  useEffect(() => {
    try {
      if (!sessionStorage.getItem("ig-updated")) return;
      sessionStorage.removeItem("ig-updated");
      toast("The builder was updated, so this page reloaded. Try that again.", 9000);
    } catch { /* no session storage */ }
  }, [toast]);
  return (
    <>
      {slug ? <Workspace key={slug} slug={slug} step={step} env={env} toast={toast} /> : fresh ? <StartBlank toast={toast} /> : <Home env={env} toast={toast} />}
      {toastMsg && <div className="toast" role="status">{toastMsg}<button onClick={() => setToast(null)} aria-label="Dismiss">{Icon.x}</button></div>}
    </>
  );
}

function Mark() {
  return <a className="brandmark" href="#/" aria-label="Instagive, by RKD Group: all campaigns"><img src={rkdMark} alt="" /><span>Instagive</span></a>;
}

/* ---------- First page: drop the client's files, or open a campaign ---------- */
function Home({ env, toast }: { env: EnvInfo | null; toast: (m: string) => void }) {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const load = () => api.list().then((r) => setList(r.projects)).catch((e) => { setList([]); toast(e.message); });
  const loadClients = () => api.clients().then((r) => setClients(r.clients)).catch(() => {});
  useEffect(() => { load(); loadClients(); }, []);
  /* A saved client starts a campaign with its brand in place; the files come on the next page */
  const startFor = (c: ClientSummary) => { pendingClient.slug = c.slug; location.hash = "/new"; };
  const removeClient = async (c: ClientSummary) => {
    if (!confirm(`Remove the saved client “${c.name}”? Campaigns already made keep their brand. It moves to clients/.trash, so you can restore it from there.`)) return;
    await api.removeClient(c.slug).catch((e) => toast(e.message)); loadClients();
  };
  /* Files collect here first, over as many drops and picks as it takes. Nothing is uploaded or read until Continue. */
  const [files, setFiles] = useState<File[]>([]);
  const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;
  const add = (more: File[]) => {
    if (busy || !more.length) return;
    const ok = more.filter(isUsableFile), skipped = more.length - ok.length;
    if (skipped) toast(`${ok.length ? `${skipped} ${skipped === 1 ? "file was" : "files were"} left out. ` : ""}Instagive takes a print PDF, logos (PNG, SVG or JPG), videos (MP4, MOV, M4V, WebM) and transcripts (SRT, VTT or text).`);
    setFiles((cur) => {
      const seen = new Set(cur.map(fileKey));
      return [...cur, ...ok.filter((f) => !seen.has(fileKey(f)) && seen.add(fileKey(f)))];
    });
  };
  /* Make the campaign folder, then read the files on the next page, where the details get confirmed */
  const start = async () => {
    if (!files.length || busy) return;
    setBusy(true);
    try {
      const p = await api.create({ name: provisionalName(files), from: "blank" });
      pendingFiles.set(p.slug, files);
      location.hash = `/p/${encodeURIComponent(p.slug)}/start`;
    } catch (e: any) { toast(e.message); setBusy(false); }
  };
  const ORDER = ["Print PDF", "Logo", "Video", "Transcript"];
  const shown = [...files].sort((a, b) => ORDER.indexOf(fileKind(a)) - ORDER.indexOf(fileKind(b)));
  const remove = async (p: ProjectSummary) => {
    if (!confirm(WEB ? `Delete “${p.name}”? It’s kept only in this browser, so this can’t be undone.` : `Delete “${p.name}”? It moves to projects/.trash, so you can restore it from there.`)) return;
    await api.remove(p.slug).catch((e) => toast(e.message)); load();
  };
  const missing = WEB ? [] : ([["ffmpeg", env?.ffmpeg], ["ffprobe", env?.ffprobe], ["poppler", env?.poppler], ["zip", env?.zip]] as const).filter(([, ok]) => ok === false).map(([n]) => n);
  return (
    <div className="home" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => { if (!e.relatedTarget) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); add([...e.dataTransfer.files]); }}>
      <DitherFog className="fog" />
      <main className="home-in">
        <p className="eyebrow">RKD Group // IG Configurator // v{version}</p>
        <h1>Instagive</h1>
        <p className="sub">Turn a client’s appeal into the page its QR code opens: the mailer, the stories and the gift form. Drop the print PDF and the story videos. Instagive reads them, fills in what it can and asks you to check the rest.</p>
        {files.length === 0 ? <>
          <label className={`upload${drag ? " on" : ""}`}>
            {Icon.upload}
            <b>Drop the print PDF and story videos</b>
            <span className="muted">Add them all at once or a few at a time. The client’s logo files help too, and so do transcripts: SRT, VTT or text files named like their videos.</span>
            <span className="btn primary lg">Choose files</span>
            <input type="file" multiple accept={ACCEPT} aria-label="Choose the print PDF and story videos" onChange={(e) => { add([...(e.target.files || [])]); e.target.value = ""; }} />
          </label>
          <a className="textlink" href="#/new">No files yet? Start with the details</a>
        </> : <>
          <div className={`upload has${drag ? " on" : ""}${busy ? " busy" : ""}`}>
            <h2 className="uptitle" aria-live="polite">{filesSummary(files)}</h2>
            <ul className="upfiles">
              {shown.map((f) => (
                <li key={fileKey(f)}>
                  <span className="kind">{fileKind(f)}</span>
                  <b title={f.name}>{f.name}</b>
                  <small>{fileSize(f.size)}</small>
                  <button className="btn sm icon ghost" aria-label={`Remove ${f.name}`} disabled={busy} onClick={() => setFiles((cur) => cur.filter((x) => fileKey(x) !== fileKey(f)))}>{Icon.x}</button>
                </li>
              ))}
            </ul>
            {!files.some(isPdfFile) && <p className="muted upnote">No print PDF yet. It gives the mailer, the copy and the gift amounts, so add it here if you have it.</p>}
            <div className="upactions">
              <label className="btn">{Icon.plus}Add more files<input type="file" multiple accept={ACCEPT} aria-label="Add more files" disabled={busy} onChange={(e) => { add([...(e.target.files || [])]); e.target.value = ""; }} /></label>
              <span className="muted">or drop them anywhere</span>
              <span className="spacer" />
              <button className="btn primary lg" disabled={busy} onClick={start}>{busy ? "Starting…" : `Continue with ${files.length} ${files.length === 1 ? "file" : "files"}`}<span className="arr" aria-hidden="true">→</span></button>
            </div>
          </div>
          <button className="textlink" disabled={busy} onClick={() => setFiles([])}>Clear the list</button>
        </>}
        {WEB && document.documentElement.dataset.igFiles === "off" && <p className="envnote">{Icon.warn}<span>This browser is blocking the storage Instagive keeps campaigns in. Leave private browsing, or open the page in Chrome, Edge or Safari.</span></p>}
        {missing.length > 0 && <p className="envnote">{Icon.warn}<span>Not installed on this computer: {missing.join(", ")}. Some files can’t be read until it is. See the README.</span></p>}
        {list && list.length > 0 && <section className="recent">
          <h2 className="eyebrow"><span>Campaigns</span></h2>
          {WEB && <p className="muted keptnote">Kept in this browser on this computer. Download the zip from the Export step to hand a campaign on.</p>}
          <div className="cards">
            {list.map((p) => (
              <div key={p.slug} className="pcard" role="button" tabIndex={0} onClick={() => go(p.slug)} onKeyDown={(e) => e.key === "Enter" && go(p.slug)} style={{ cursor: "pointer" }}>
                <div className="hero" style={{ background: p.logo ? "var(--warmth)" : p.primary }}>
                  {p.logo ? <img src={fileUrl(p.slug, p.logo)} alt="" /> : <b style={{ color: "var(--warmth)", fontSize: 18 }}>{p.orgName}</b>}
                </div>
                <div className="body">
                  <b>{p.name}</b>
                  <small>{p.campaign}</small>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className="chip">{p.stories} stories</span>
                    <span className="chip">{p.pieces} print pieces</span>
                    <span className="spacer" />
                    <button className="btn sm icon ghost" aria-label={`Delete ${p.name}`} onClick={(e) => { e.stopPropagation(); remove(p); }}>{Icon.trash}</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>}
        {clients.length > 0 && <section className="recent clients">
          <h2 className="eyebrow"><span>Saved clients</span></h2>
          <ul className="clientlist">
            {clients.map((c) => (
              <li key={c.slug}>
                <button className="client" onClick={() => startFor(c)} title={`Start a campaign for ${c.name}`}>
                  {c.logo ? <img src={clientFileUrl(c.slug, c.logo)} alt="" /> : <span className="sw" style={{ background: c.primary }} aria-hidden="true" />}
                  <b>{c.name}</b>
                  <small>New campaign<span className="arr" aria-hidden="true">→</span></small>
                </button>
                <button className="btn sm icon ghost" aria-label={`Remove the saved client ${c.name}`} onClick={() => removeClient(c)}>{Icon.trash}</button>
              </li>
            ))}
          </ul>
        </section>}
      </main>
    </div>
  );
}

/* ---------- Project workspace ---------- */
function Workspace({ slug, step, env, toast }: { slug: string; step: StepId; env: EnvInfo | null; toast: (m: string) => void }) {
  const store = useProjectStore(slug);
  const [af, setAf] = useState<{ tab: AutofillTab; url?: string } | null>(() => {
    const url = pendingSite.get(slug);
    if (!url) return null;
    pendingSite.delete(slug);
    return { tab: "website", url };
  });
  const autofill = useCallback((tab: AutofillTab = "website", url?: string) => setAf({ tab, url }), []);
  const { project, undo, redo } = store;
  const issues = useIssues(project);
  const select = useCallback((s: StepId, quiet?: boolean) => go(slug, s, quiet), [slug]);
  /* A click in the preview: the editor turns to that field's page, quietly, and the field is pointed out */
  const reveal = useCallback((path: string) => { const s = stepForPath(path); go(slug, s, true); revealField(path, s); }, [slug]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return; // native undo inside fields
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [undo, redo]);

  /* The compact mark sits over video, so a white box around it is cleared: whenever a mark made of pixels is
     set, however it got there. The file as supplied stays in the campaign. */
  const mark = project?.config.brand.mark ?? null;
  const marksSeen = useRef(new Set<string>());
  useEffect(() => {
    if (!mark || !canClearWhite(mark) || marksSeen.current.has(`${slug}/${mark}`)) return;
    marksSeen.current.add(`${slug}/${mark}`);
    api.clearWhite(slug, mark).then((r) => {
      if (!r.changed) return;
      store.patchQuiet((d) => {
        d.assets[r.asset.path] = r.asset;
        if (d.config.brand.mark === mark) d.config.brand.mark = r.asset.path;
      }, true);
    }).catch(() => {});
  }, [slug, mark]);

  /* The QR code makes itself: once the published URL is a real address, and again whenever that changes.
     If it fails, the QR step still has its Generate button. */
  const pub = project?.config.build.baseUrl ?? "", qr = project?.config.qr;
  const qrDue = !!project && isPublishedUrl(pub) && !(qr?.file && qr.url === pub);
  useEffect(() => {
    if (!qrDue || !qr) return;
    const t = setTimeout(() => {
      api.qr(slug, { url: pub, ink: qr.ink, level: qr.level }).then((r) => store.patchQuiet((d) => {
        if (d.config.build.baseUrl !== r.url) return; // the address changed again while this was being made
        d.config.qr.file = r.file; d.config.qr.version = r.version; d.config.qr.url = r.url;
      }, true)).catch(() => {});
    }, 1200);
    return () => clearTimeout(t);
  }, [slug, pub, qrDue, qr?.ink, qr?.level]);

  /* The fit check runs itself (FitRunner). Its results are saved with the campaign, without an undo step. */
  const [fitBusy, setFitBusy] = useState(false);
  const fitConfig = useMemo(() => project && (resolvedConfig(project.config) as Config), [project?.config]);
  useClientFonts(project?.slug, project?.config);
  const fitDone = useCallback((qa: QaRun) => store.patchQuiet((d) => { d.qa = qa; }, "silent"), [store.patchQuiet]);

  const ctx = useMemo<EditorCtx | null>(() => project && ({
    project, slug, update: store.update, patchQuiet: store.patchQuiet, issues, fitBusy, env, step, select, toast, autofill, reveal,
  }), [project, slug, store.update, store.patchQuiet, issues, fitBusy, env, step, select, toast, autofill, reveal]);

  if (store.error && !project) return <div className="home"><div className="top"><Mark /></div><div className="home-in"><h1>Couldn’t open “{slug}”</h1><p className="sub">{store.error}</p><button className="btn" onClick={() => go(null)}>All campaigns</button></div></div>;
  if (!ctx || !project) return <div className="home"><div className="top"><Mark /></div></div>;

  if ((step as string) === "start") return <Ctx.Provider value={ctx}><Start go={(s) => go(slug, s)} /></Ctx.Provider>;

  const errs = issues.filter((i) => i.level === "error").length;
  /* Details is a page of settings, not something to watch on a phone: it gets the preview's room as well */
  const full = stageOf(step) === "details" || stageOf(step) === "mailer"; // pages that take the preview's room
  const saveLabel = { idle: "", saving: "Saving…", saved: "All changes saved", error: "Save failed: " + store.error }[store.save];
  return (
    <Ctx.Provider value={ctx}>
      <div className="shell">
        <div className="top">
          <Mark />
          <div className="crumb"><a href="#/" style={{ color: "inherit", textDecoration: "none" }}>Campaigns</a><span>/</span><b>{project.name}</b></div>
          <span className={`savestate${store.save === "error" ? " err" : ""}`}>{saveLabel}</span>
          <span className="spacer" />
          <button className="btn icon ghost" title="Undo (⌘Z)" aria-label="Undo" disabled={!store.canUndo} onClick={undo}>{Icon.undo}</button>
          <button className="btn icon ghost" title="Redo (⇧⌘Z)" aria-label="Redo" disabled={!store.canRedo} onClick={redo}>{Icon.redo}</button>
          <button className="btn" onClick={() => autofill()}>{Icon.wand}Autofill</button>
          <a className="btn" href={previewUrl(slug)} target="_blank" rel="noreferrer">{Icon.ext}Open preview</a>
          <button className="btn primary" onClick={() => select("publish")}>{Icon.ship}Export{errs ? <span className="badge err" style={{ marginLeft: 2 }}>{errs}</span> : null}</button>
        </div>
        <div className={`work${full ? " full" : ""}`}>
          <JourneyRail />
          <Editor />
          {!full && <Preview />}
        </div>
      </div>
      {af && <AutofillModal tab={af.tab} startUrl={af.url} onClose={() => setAf(null)} />}
      {fitConfig && <FitRunner slug={slug} config={fitConfig} raw={project.config} saved={project.qa} onBusy={setFitBusy} onDone={fitDone} />}
    </Ctx.Provider>
  );
}
