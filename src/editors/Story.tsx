/* One story: the video (or a placeholder with its script), the title card, the circle and the captions. */
import { useRef, useState, useSyncExternalStore } from "react";
import type { Job, TranscribeResult, VideoResult } from "../../shared/api.ts";
import { parseTranscript, titleIdeas } from "../../shared/extract.ts";
import { resolveColors } from "../../shared/color.ts";
import { escapeHtml, starsToEm, stripTags } from "../../shared/rich.ts";
import { blankStory, storyLabels, titleStars, uid, type Caption, type Story } from "../../shared/schema.ts";
import { storyStep } from "../../shared/validate.ts";
import { api, fileUrl, waitJob } from "../api.ts";
import { Field, Icon, Issues, JobView, Rich, Section, Seg, StoryTitle, Text, More } from "../fields.tsx";
import { useEd, type EditorCtx } from "../store.ts";
import { Head } from "./index.tsx";
import { TranscriptModal } from "../Autofill.tsx";

/* Video jobs outlive the editor panel: switching steps mid-encode keeps the progress */
const jobs = new Map<string, Job | null>();
const subs = new Set<() => void>();
const setJob = (id: string, j: Job | null) => { jobs.set(id, j); subs.forEach((f) => f()); };
const useJob = (id: string) => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => jobs.get(id) ?? null);

function findStory(cfg: EditorCtx["project"]["config"], id: string): Story | undefined {
  for (const set of cfg.storySets) for (const s of set.stories) if (s.id === id) return s;
}

type Runner = Pick<EditorCtx, "slug" | "update" | "toast" | "env" | "project">;

/* Speech to text on this machine (whisper.cpp). Fills the story's transcript and, while the title is still a
   placeholder, a title idea, both tagged for a check. Captions stay a deliberate step in the transcript panel. */
export async function transcribeStory(ed: Runner, storyId: string, source: string, opts: { force?: boolean } = {}): Promise<string | null> {
  if (!ed.env?.whisper) return null;
  setJob(storyId, { id: "", kind: "transcribe", status: "queued", steps: [{ label: "Transcribe speech", status: "running" }], progress: 0, log: [], startedAt: "" });
  try {
    const c = ed.project.config;
    const { job } = await api.transcribe(ed.slug, { source, lang: c.lang, prompt: `${c.org.name}. ${c.campaign.name.replace(/\[[^\]]*\]/g, "")}`.trim() });
    const done = await waitJob<TranscribeResult>(job.id, (j) => setJob(storyId, j));
    const srt = done.result!.srt;
    if (!srt.trim()) { ed.toast("No speech was found in the video."); setJob(storyId, null); return null; }
    ed.update((d) => {
      let si = -1, ii = -1;
      d.config.storySets.forEach((set, a) => set.stories.forEach((x, b) => { if (x.id === storyId) { si = a; ii = b; } }));
      if (si < 0) return;
      const s = d.config.storySets[si].stories[ii];
      if (s.transcript && !opts.force) return;
      s.transcript = srt;
      const P = `storySets.${si}.stories.${ii}`;
      const idea = titleIdeas(parseTranscript(srt).text)[0];
      if (idea && /^\s*(\[[^\]]*\])?\s*$/.test(stripTags(s.name))) {
        s.lead = idea.lead; s.name = idea.name;
        d.filled = { ...(d.filled || {}), [P + ".lead"]: "transcript", [P + ".name"]: "transcript" };
      }
    });
    setTimeout(() => setJob(storyId, null), 1500);
    return srt;
  } catch (e: any) {
    setJob(storyId, null);
    ed.toast("Transcript failed: " + e.message);
    return null;
  }
}
export async function processVideo(ed: Runner, storyId: string, source: string, startAt: number) {
  setJob(storyId, { id: "", kind: "video", status: "queued", steps: [{ label: "Queued", status: "running" }], progress: 0, log: [], startedAt: "" });
  try {
    const { job } = await api.video(ed.slug, { storyId, source, startAt });
    const done = await waitJob<VideoResult>(job.id, (j) => setJob(storyId, j));
    const r = done.result!;
    ed.update((d) => {
      const s = findStory(d.config, storyId); if (!s) return;
      s.video = r.video; s.poster = r.poster; s.dur = r.dur; s.processing = r.processing; s.startAt = startAt;
      s.source = { file: source, name: source.split("/").pop() || source, probe: r.sourceProbe };
      s.placeholder = null;
    });
    const story = findStory(ed.project.config, storyId);
    if (ed.env?.whisper && !story?.transcript) { await transcribeStory(ed, storyId, r.video); return; }
    setTimeout(() => setJob(storyId, null), 2500);
  } catch (e: any) {
    if (e.job) setJob(storyId, e.job); else setJob(storyId, { id: "", kind: "video", status: "error", steps: [], progress: 0, log: [], error: e.message, startedAt: "" });
    ed.toast("Video processing failed: " + e.message);
  }
}

export function StoryEditor({ setIdx, idx }: { setIdx: number; idx: number }) {
  const ed = useEd();
  const { project, slug, update, patchQuiet, select, toast } = ed;
  const c = project.config;
  const set = c.storySets[setIdx];
  const s = set?.stories[idx];
  const job = useJob(s?.id || "");
  /* A new story opens on the video drop. The placeholder card shows first only once someone has written one. */
  const wrotePlaceholder = !!s?.placeholder && !/\[[^\]]+\]/.test(`${s.placeholder.visual} ${s.placeholder.audio}`);
  const [mode, setMode] = useState<"video" | "placeholder">(s?.video || !wrotePlaceholder ? "video" : "placeholder");
  const [busy, setBusy] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const [startAt, setStartAt] = useState(s?.startAt ?? 0);
  const [tx, setTx] = useState(false);
  const vid = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  if (!set || !s) return <><Head title="Story" /><div className="ed-body"><p className="muted">This story no longer exists.</p></div></>;

  const P = `storySets.${setIdx}.stories.${idx}`;
  const edit = (fn: (s: Story) => void, key?: string) => update((d) => fn(d.config.storySets[setIdx].stories[idx]), key ? P + key : undefined);
  const rc = resolveColors(c);
  const title = s ? titleStars(s) : "";
  const running = job && (job.status === "running" || job.status === "queued");
  const runner: Runner = { slug, update, toast, env: ed.env, project };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/^video\//.test(f.type) && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name)) { toast("Choose a video file."); return; }
    setBusy(0);
    try {
      const { asset } = await api.upload(slug, f, "uploads", setBusy);
      patchQuiet((d) => { d.assets[asset.path] = asset; });
      setBusy(null);
      await processVideo(runner, s.id, asset.path, 0);
      setStartAt(0);
    } catch (e: any) { toast("Upload failed: " + e.message); setBusy(null); }
  };
  const posterFromFrame = async () => {
    const v = vid.current; if (!v || !s.video) return;
    try {
      const { asset } = await api.poster(slug, { video: s.video, t: v.currentTime });
      patchQuiet((d) => { d.assets[asset.path] = asset; });
      edit((x) => { x.poster = asset.path; });
      toast(`Poster set from ${v.currentTime.toFixed(1)} s.`);
    } catch (e: any) { toast(e.message); }
  };
  const removeVideo = () => edit((x) => {
    x.video = null; x.poster = null; x.processing = null;
    x.placeholder = x.placeholder || { visual: "Video to come", audio: "Voiceover" };
  });
  const move = (d: number) => {
    const to = idx + d; if (to < 0 || to >= set.stories.length) return;
    update((x) => { const a = x.config.storySets[setIdx].stories; const [m] = a.splice(idx, 1); a.splice(to, 0, m); });
    select(storyStep(setIdx, to));
  };
  const remove = () => {
    if (!confirm(`Delete story ${idx + 1}, “${storyLabels(s, idx).label}”? Undo brings it back.`)) return;
    update((x) => { x.config.storySets[setIdx].stories.splice(idx, 1); });
    select(set.stories.length > 1 ? storyStep(setIdx, Math.max(0, idx - 1)) : "cta");
  };
  const duplicate = () => {
    if (set.stories.length >= 6) return;
    update((x) => { const a = x.config.storySets[setIdx].stories; a.splice(idx + 1, 0, { ...structuredClone(s), id: uid("s-") }); });
    select(storyStep(setIdx, idx + 1));
  };
  const caps = s.captions;
  const setCaps = (list: Caption[]) => edit((x) => { x.captions = list; }, ".captions");
  const p = s.processing;

  return <>
    <Head title={<span className="row"><span>Story {idx + 1}</span><span className="muted">of {set.stories.length}{c.storySets.length > 1 ? ` · ${set.title}` : ""}</span><span className="spacer" />
      <button className="btn sm icon ghost" aria-label="Move earlier" disabled={!idx} onClick={() => move(-1)}>{Icon.up}</button>
      <button className="btn sm icon ghost" aria-label="Move later" disabled={idx === set.stories.length - 1} onClick={() => move(1)}>{Icon.down}</button>
      <button className="btn sm icon ghost" aria-label="Duplicate story" disabled={set.stories.length >= 6} onClick={duplicate}>{Icon.copy}</button>
      <button className="btn sm icon ghost danger" aria-label="Delete story" onClick={remove}>{Icon.trash}</button></span>}>
      The video is the clock: the story advances when it ends.
    </Head>
    <div className="ed-body">
      <Section title="Media" path={P + ".video"} right={<Seg value={mode} onChange={(m) => { setMode(m); if (m === "placeholder" && !s.placeholder) edit((x) => { x.placeholder = { visual: "Video to come", audio: "Voiceover" }; }); }}
        options={[{ value: "video", label: "Video" }, { value: "placeholder", label: "Placeholder" }]} />}>
        {mode === "video" ? <>
          {s.video ? (
            <div className="vcard">
              <video ref={vid} src={fileUrl(slug, s.video)} poster={fileUrl(slug, s.poster)} controls playsInline preload="metadata" />
              <div className="stack" style={{ gap: 8 }}>
                <dl className="facts">
                  <dt>Length</dt><dd>{(s.dur / 1000).toFixed(1)} s</dd>
                  {p && <><dt>Delivered</dt><dd>{p.output.width}×{p.output.height} {p.output.codec.toUpperCase()}</dd></>}
                  {p?.loudness && <><dt>Loudness</dt><dd>{p.loudness.inputI.toFixed(1)} → {(p.loudness.outputI ?? -16).toFixed(1)} LUFS</dd></>}
                  {p && <><dt>Encode</dt><dd>{p.reencoded ? "Re-encoded" : "Stream copy"}{p.trimmedFrom ? `, from ${p.trimmedFrom} s` : ""}</dd></>}
                  {s.source && <><dt>Source</dt><dd style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.source.name}>{s.source.name}</dd></>}
                </dl>
                <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                  <button className="btn sm" onClick={posterFromFrame}>{Icon.image}Poster from this frame</button>
                  <button className="btn sm" onClick={() => file.current?.click()} disabled={!!running}>{Icon.upload}Replace</button>
                  <button className="btn sm ghost danger" onClick={removeVideo}>Remove</button>
                </div>
                {p?.notes?.length ? <small className="muted">{p.notes.join(" ")}</small> : null}
              </div>
            </div>
          ) : !running && (
            <div className={`dropzone${drag ? " drag" : ""}`} role="button" tabIndex={0} onClick={() => file.current?.click()}
              onKeyDown={(e) => e.key === "Enter" && file.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files[0]); }}>
              {Icon.film}
              <b>{busy != null ? `Uploading… ${Math.round(busy * 100)}%` : "Drop the story video"}</b>
              <span>Approved client footage only. Vertical 9:16 works best; it’s cropped to 720×1280, encoded as H.264 and leveled to −16 LUFS.</span>
            </div>
          )}
          <input ref={file} type="file" accept="video/*,.mov,.mp4,.m4v" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
          <JobView job={job} />
          {s.source && (
            <More id="story-trim" note="Trim the start of the video">
              <Field label="Start at" hint="Trims the start of the source and re-processes. Use it to skip a slate or a run-up.">
                <div className="row">
                  <input className="inp" type="number" min={0} step={0.1} style={{ width: 100 }} value={startAt} onChange={(e) => setStartAt(Number(e.target.value))} />
                  <span className="muted">seconds</span>
                  <button className="btn sm" disabled={!!running || startAt === s.startAt} onClick={() => processVideo(runner, s.id, s.source!.file, startAt)}>Re-process</button>
                </div>
              </Field>
            </More>
          )}
          <Issues path={P + ".video"} />
        </> : <>
          <p className="muted" style={{ margin: 0 }}>Holds the place of a story still in production. The script runs as captions over a tagged slate, so reviewers can follow the arc.</p>
          <Text path={P + ".placeholder.visual"} label="Visual" hint="What the footage will show." />
          <Text path={P + ".placeholder.audio"} label="Audio" hint="Who speaks." />
          <Field label="Length" hint="Placeholder stories run this long.">
            <div className="row"><input className="inp" type="number" min={3} step={0.5} style={{ width: 100 }} value={s.dur / 1000} onChange={(e) => edit((x) => { x.dur = Math.round(Number(e.target.value) * 1000); }, ".dur")} /><span className="muted">seconds</span></div>
          </Field>
          <Issues path={P + ".placeholder"} />
        </>}
      </Section>

      <Section title="Title card" lede="One line from the story, under 60 characters."
        right={<button className="btn sm" onClick={() => setTx(true)}>{Icon.wand}{s.transcript ? "Ideas from the transcript" : "Add a transcript"}</button>}>
        <StoryTitle P={P} />
        {/* how it reads on the card: white, with the marked words in the client's color */}
        {title && <div className="tprev" style={{ ["--p" as any]: rc.primary }}>
          <span dangerouslySetInnerHTML={{ __html: starsToEm(escapeHtml(title)) }} />
          {s.meta && !/^\[[^\]]*\]$/.test(s.meta.trim()) && <small>{s.meta}</small>}
        </div>}
        <Text path={P + ".meta"} label="Credit line" hint="Who’s speaking, or the series name." />
      </Section>

      <Section title="Captions" path={P + ".captions"} lede={s.video ? "Only for clean footage. Leave empty if the video has captions burned in." : "The script, one line at a time."}
        right={<div className="row" style={{ gap: 6 }}>
          <button className="btn sm" onClick={() => setTx(true)}>{Icon.wand}From transcript</button>
          <button className="btn sm" onClick={() => setCaps([...caps, [Math.min(s.dur - 1000, (caps.at(-1)?.[0] ?? 0) + 3500), ""]])}>{Icon.plus}Line</button>
        </div>}>
        {caps.length ? <div className="lrows">
          {caps.map(([t, txt], i) => (
            <div className="lrow cap" key={i}>
              <input className="inp mono" type="number" step={0.1} min={0} aria-label="Shows at (seconds)" value={+(t / 1000).toFixed(2)}
                onChange={(e) => setCaps(caps.map((cp, j) => (j === i ? [Math.round(Number(e.target.value) * 1000), cp[1]] : cp)))}
                onBlur={() => setCaps([...caps].sort((a, b) => a[0] - b[0]))} />
              <input className="inp" value={txt} aria-label="Caption text" onChange={(e) => setCaps(caps.map((cp, j) => (j === i ? [cp[0], e.target.value] : cp)))} />
              <button className="btn sm icon ghost" aria-label="Remove line" onClick={() => setCaps(caps.filter((_, j) => j !== i))}>{Icon.x}</button>
            </div>
          ))}
          <small className="muted">Seconds from the start. Each line replaces the one before it.</small>
        </div> : <p className="muted" style={{ margin: 0 }}>No captions.</p>}
      </Section>

      <More block id="story-more" note="Circle and header labels, Give sub-line, story set" paths={[P + ".ring", P + ".label", P + ".cta"]}>
      <Section title="Labels" lede="Both follow the title. Write one here only to say it differently; clear it to follow the title again.">
        <div className="grid2">
          <Text path={P + ".ring"} label="Circle" max={12} placeholder={storyLabels({ ...s, ring: "" }, idx).ring} hint="Under the story circle." />
          <Text path={P + ".label"} label="Header" warn={28} placeholder={storyLabels({ ...s, label: "" }, idx).label} hint="Next to the mark." />
        </div>
        <Text path={P + ".cta"} label="Give sub-line" placeholder={c.cta.subtitle} warn={60} hint="Leave empty to use the shared sub-line. No per-story asks." />
      </Section>
      <Section title="Story set">
        <div className="row">
          <input className="inp" value={set.title} aria-label="Set name" onChange={(e) => update((x) => { x.config.storySets[setIdx].title = e.target.value; }, `set${setIdx}title`)} />
          {c.storySets.length > 1 && <button className="btn sm danger" onClick={() => {
            if (!confirm(`Delete the set “${set.title}” and its ${set.stories.length} stories?`)) return;
            update((x) => { x.config.storySets.splice(setIdx, 1); }); select(storyStep(0, 0));
          }}>Delete set</button>}
        </div>
        <small className="muted">{c.storySets.length > 1 ? "With the review toggle on (Export, More options), reviewers switch sets with ?option=2. Otherwise only the first set ships." : "A second set is an alternative cut of the stories, for the client to compare."}</small>
        <div><button className="btn sm" onClick={() => {
          const n = c.storySets.length;
          update((x) => { x.config.storySets.push({ id: uid(), title: `Option ${n + 1}`, stories: [blankStory(1), blankStory(2), blankStory(3)] }); });
          select(storyStep(n, 0));
        }}>{Icon.plus}Add a story set</button></div>
        {set.stories.length < 6 && <div><button className="btn sm" onClick={() => { update((x) => { x.config.storySets[setIdx].stories.push(blankStory(set.stories.length + 1)); }); select(storyStep(setIdx, set.stories.length)); }}>{Icon.plus}Add a story to this set</button></div>}
      </Section>
      </More>
    </div>
    {tx && <TranscriptModal setIdx={setIdx} idx={idx} onClose={() => setTx(false)} />}
  </>;
}
