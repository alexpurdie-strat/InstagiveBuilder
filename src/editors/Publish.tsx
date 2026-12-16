/* Check and ship: the validation list, build switches, interface strings, and the export. */
import { useState } from "react";
import type { ExportInfo, Job } from "../../shared/api.ts";
import { DEFAULT_STRINGS, today, type Strings } from "../../shared/schema.ts";
import { countBy } from "../../shared/validate.ts";
import { api, waitJob } from "../api.ts";
import { Icon, JobView, Section, Text, Toggle } from "../fields.tsx";
import { useEd } from "../store.ts";
import { Head } from "./index.tsx";

const STEP_NAMES: Record<string, string> = {
  brand: "Client brand", campaign: "Campaign", mailer: "Mailer", qr: "QR code", cta: "Give button",
  donate: "Gift page", checkout: "Checkout", thanks: "Thank-you", publish: "Publish",
};
const stepName = (s: string) => STEP_NAMES[s] || (s.startsWith("story:") ? `Story ${Number(s.split(":")[2]) + 1}` : s);

export function PublishEditor() {
  const { project, slug, issues, select, patchQuiet, toast, update } = useEd();
  const c = project.config;
  const [job, setJob] = useState<Job | null>(null);
  const [showStrings, setShowStrings] = useState(false);
  const n = countBy(issues) as Record<string, number>;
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
    <Head title="Check and export">A static folder that runs from any host, plus a zip of it.</Head>
    <div className="ed-body">
      <Section title="Checklist" right={<div className="chips">
        <span className={`chip ${n.error ? "err" : "ok"}`}>{n.error || 0} to fix</span>
        <span className={`chip ${n.warn ? "warn" : ""}`}>{n.warn || 0} to check</span>
      </div>}>
        {issues.length ? <div className="issues">
          {issues.map((i, k) => (
            <div key={k} className={`issue ${i.level}`}>{i.level === "info" ? Icon.info : Icon.warn}
              <span><b>{stepName(i.step)}</b> · {i.msg}</span>
              {i.step !== "publish" && <button onClick={() => select(i.step)}>Go</button>}
            </div>
          ))}
        </div> : <div className="issue info">{Icon.check}<span>Everything checks out.</span></div>}
      </Section>

      <Section title="Fit check" lede="Renders the page at the 13 sizes we check every campaign at and measures clipping and overflow. Run it from Fit check in the preview.">
        {project.qa ? <>
          <div className="chips">
            <span className="chip">Last run {new Date(project.qa.at).toLocaleString()}</span>
            {(() => { const e = project.qa.results.reduce((a, r) => a + r.issues.length, 0); return <span className={`chip ${e ? "warn" : "ok"}`}>{e ? `${e} findings` : "All sizes fit"}</span>; })()}
          </div>
          {project.qa.results.filter((r) => r.issues.length).map((r) => (
            <div key={`${r.w}x${r.h}`} className="issue warn">{Icon.warn}<span><b>{r.w}×{r.h}</b> ({r.layout}) · {r.issues.map((i) => i.msg).join(" ")}</span></div>
          ))}
        </> : <p className="muted" style={{ margin: 0 }}>Not run yet.</p>}
      </Section>

      <Section title="Build">
        <Text path="build.baseUrl" label="Published URL" mono hint="The QR code encodes this." />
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

      <Section title="Export" right={<button className="btn sm accent" disabled={!!job && job.status === "running"} onClick={run}>{Icon.ship}{exp ? "Export again" : "Export"}</button>}>
        {errors.length > 0 && <div className="issue warn">{Icon.warn}<span>{errors.length} errors are still open. The export runs, but fix them before it ships.</span></div>}
        <JobView job={job} />
        {exp && <div className="stack" style={{ gap: 8 }}>
          <dl className="facts">
            <dt>Exported</dt><dd>{new Date(exp.at).toLocaleString()}</dd>
            <dt>Version</dt><dd>{exp.version}</dd>
            <dt>Files</dt><dd>{exp.files} · {(exp.bytes / 1048576).toFixed(1)} MB</dd>
            <dt>Folder</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{exp.dir}</dd>
          </dl>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            <a className="btn sm" href={exp.url} target="_blank" rel="noreferrer">{Icon.ext}Open the export</a>
            <a className="btn sm" href={`/exports/${encodeURIComponent(slug)}/${zipName}`} download>Download zip</a>
            <button className="btn sm" onClick={() => api.reveal(exp.dir).catch((e) => toast(e.message))}>{Icon.folder}Show in Finder</button>
          </div>
          <small className="muted">Upload the folder’s contents to the published URL (GitHub Pages works as is). The README inside lists the checks.</small>
        </div>}
      </Section>
    </div>
  </>;
}
