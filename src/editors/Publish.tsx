/* The Export page's two ends: the checklist, and the export with its build settings.
   The QR code sits between them (Qr.tsx). */
import { useState } from "react";
import type { ExportInfo, Job } from "../../shared/api.ts";
import { DEFAULT_STRINGS, today, type Strings } from "../../shared/schema.ts";
import { QA_SIZES, fitCurrent } from "../../shared/fit.ts";
import { countBy, plainMsg, stepName, type Issue } from "../../shared/validate.ts";
import { WEB, api, exportFileUrl, waitJob } from "../api.ts";
import { Icon, JobView, More, Section, Text, Toggle } from "../fields.tsx";
import { showPreviewSize } from "../Preview.tsx";
import { useEd } from "../store.ts";
import { Head } from "./index.tsx";


/* What the page still needs. The fit check runs by itself (FitRunner) and its findings are rows here like any
   other; Go on one of them also turns the preview to the size it shows at. */
export function ChecksEditor() {
  const { project, issues, select, reveal, fitBusy } = useEd();
  const n = countBy(issues) as Record<string, number>;
  const errors = issues.filter((i) => i.level === "error");
  /* Needed before it ships (to fix, then to do), and notes that are fine to leave */
  const todo = [...errors, ...issues.filter((i) => i.level === "warn")];
  const optional = issues.filter((i) => i.level === "info");
  const todoCount = todo.length - errors.length;
  /* On the mailer's canvas nothing is open until something is selected, so Go selects what the row is about */
  const go = (i: Issue) => { if (i.step === "mailer" && /^mailer\.(pieces\.\d|title|scanNote|openLabel|desk)/.test(i.path)) reveal(i.path); else select(i.step); if (i.size) showPreviewSize(i.size[0], i.size[1]); };
  const row = (i: Issue, k: number) => (
    <div key={k} className={`issue ${i.level}`}>{i.level === "info" ? Icon.info : Icon.warn}
      <span><b>{stepName(i.step)}</b> · {plainMsg(i)}</span>
      {i.step !== "publish" && <button onClick={() => go(i)}>Go</button>}
    </div>
  );
  const fits = fitCurrent(project.qa, project.config) && !issues.some((i) => i.size);
  return <>
    <Head title="Checklist">What the page still needs before it goes out.</Head>
    <div className="ed-body">
      <Section title="To do" right={<div className="chips">
        <span className={`chip ${n.error ? "err" : "ok"}`}>{n.error || 0} to fix</span>
        <span className={`chip ${todoCount ? "warn" : "ok"}`}>{todoCount} to do</span>
        {fitBusy ? <span className="chip" title={`Measuring the page at the ${QA_SIZES.length} sizes every campaign is checked at`}>Checking fit…</span>
          : fits ? <span className="chip ok" title="No clipping or overflow at any of the sizes every campaign is checked at">Fits {QA_SIZES.length} sizes</span> : null}
      </div>}>
        {todo.length ? <div className="issues">{todo.map(row)}</div> : <div className="issue info">{Icon.check}<span>Everything needed is done.</span></div>}
        {optional.length > 0 && (
          <More id="publish-optional" label="Optional" note={`${optional.length} ${optional.length === 1 ? "note" : "notes"} that won’t hold up the export`}>
            <div className="issues">{optional.map(row)}</div>
          </More>
        )}
      </Section>
    </div>
  </>;
}

/* The static folder and its zip, and the build settings most campaigns leave alone */
export function ExportEditor() {
  const { project, slug, issues, patchQuiet, toast, update } = useEd();
  const c = project.config;
  const [job, setJob] = useState<Job | null>(null);
  const [showStrings, setShowStrings] = useState(false);
  const errors = issues.filter((i) => i.level === "error");
  const exp = project.lastExport;

  const run = async () => {
    setJob({ id: "", kind: "export", status: "queued", steps: [{ label: "Starting", status: "running" }], progress: 0, log: [], startedAt: "" });
    try {
      const { job } = await api.exportSite(slug, { config: c });
      const done = await waitJob<ExportInfo>(job.id, setJob);
      patchQuiet((d) => { d.lastExport = done.result!; });
      toast(`Exported ${done.result!.files} files.`);
    } catch (e: any) { if (e.job) setJob(e.job); toast("Export failed: " + e.message); }
  };
  const zipName = exp ? exp.zip.split("/").pop() : "";

  return <>
    <Head title="Export">A static folder that runs from any host, plus a zip of it.</Head>
    <div className="ed-body">
      <Section title="Folder and zip" right={<button className="btn sm accent" disabled={!!job && job.status === "running"} onClick={run}>{Icon.ship}{exp ? "Export again" : "Export"}</button>}>
        {errors.length > 0 && <div className="issue warn">{Icon.warn}<span>{errors.length} errors are still open. The export runs, but fix them before it ships.</span></div>}
        <JobView job={job} />
        {exp && <div className="stack" style={{ gap: 8 }}>
          <dl className="facts">
            <dt>Exported</dt><dd>{new Date(exp.at).toLocaleString()}</dd>
            <dt>Version</dt><dd>{exp.version}</dd>
            <dt>Files</dt><dd>{exp.files} · {(exp.bytes / 1048576).toFixed(1)} MB</dd>
            {!WEB && <><dt>Folder</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{exp.dir}</dd></>}
          </dl>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            <a className="btn sm" href={exp.url} target="_blank" rel="noreferrer">{Icon.ext}Open the export</a>
            <a className="btn sm" href={exportFileUrl(slug, zipName || "")} download>Download zip</a>
            {!WEB && <button className="btn sm" onClick={() => api.reveal(exp.dir).catch((e) => toast(e.message))}>{Icon.folder}Show in Finder</button>}
          </div>
          <small className="muted">{WEB ? "Unzip it and upload what’s inside" : "Upload the folder’s contents"} to the published URL (GitHub Pages works as is). The README inside lists the checks.</small>
        </div>}
      </Section>

      <More block id="publish-more" note="Asset version, language, review and tracking switches, fonts, interface text"
        paths={["build.assetVersion", "lang", "build.persistWatched", "build.analytics", "build.selfHostFonts", "strings"]}>
      <Section title="Build">
        <div className="grid2">
          <div className="stack">
            <Text path="build.assetVersion" label="Asset version" mono hint="Appended to every file URL so updates beat caches." />
            <div><button className="btn sm" onClick={() => update((d) => { d.config.build.assetVersion = today(); })}>Use today</button></div>
          </div>
          <Text path="lang" label="Language" mono />
        </div>
        <Toggle path="build.reviewToggle" label="Review toggle" desc={c.storySets.length > 1 ? `Ships all ${c.storySets.length} story sets with an option bar.` : "Ships an option bar when there’s more than one story set."} />
        <Toggle path="build.persistWatched" label="Remember watched stories" desc="For the browser session; circles turn gray." />
        <Toggle path="build.analytics" label="Analytics events" desc="Pushes view, story, give and payment events to dataLayer." />
        <Toggle path="build.selfHostFonts" label="Self-host fonts" desc="Downloads the font files into the export instead of linking Google Fonts." />
      </Section>

      <Section title="Interface text" right={<button className="btn sm ghost" onClick={() => setShowStrings((v) => !v)}>{showStrings ? "Hide" : `Show ${Object.keys(DEFAULT_STRINGS).length}`}</button>}
        lede="Buttons, labels and screen-reader text. Edit to localize.">
        {showStrings && <div className="stack">
          {(Object.keys(DEFAULT_STRINGS) as (keyof Strings)[]).map((k) => (
            <Text key={k} path={`strings.${k}`} label={<span className="mono" style={{ fontWeight: 500 }}>{k}</span>} />
          ))}
        </div>}
      </Section>
      </More>
    </div>
  </>;
}
