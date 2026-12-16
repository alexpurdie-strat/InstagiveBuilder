/* A new campaign, second page: the one review screen. The files dropped on the first page are read here: the
   print PDF becomes pieces on the desk and fills the copy, amounts and appeal code, and gives the logo and main
   color; logo files fill the logo slots; videos and transcripts fill the stories. The page then shows all of it for one check: what could be inferred about the campaign itself
   (client, campaign name, website, an earlier campaign for the same client), and under that every value the
   files filled in, editable in place, and nothing to accept: a value that's right needs nothing. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ClientSummary, ProjectSummary } from "../shared/api.ts";
import { clientFileRefs, copyClientParts, sameName } from "../shared/client.ts";
import { campaignFromFile, guessOrg, prettyName, scanMailer } from "../shared/extract.ts";
import type { AssetInfo, Config, FilledMarks, Project } from "../shared/schema.ts";
import { WEB, api } from "./api.ts";
import { addLogoFiles, addStoryFiles, applyFills, brandFromPdf, importMailerPdf, isLogoFile, isScriptFile, isVideoFile, mailerFills } from "./Autofill.tsx";
import { DitherFog } from "./DitherFog.tsx";
import { Icon, JobView } from "./fields.tsx";
import { ReviewList } from "./Review.tsx";
import { getIn, setIn, useEd } from "./store.ts";

/* ---------- the first page hands its files over here ---------- */

export const pendingFiles = new Map<string, File[]>();
/* A new client's website, for Autofill to scan once the editor opens */
export const pendingSite = new Map<string, string>();
/* A saved client picked on the first page, for the details page to start from */
export const pendingClient: { slug: string | null } = { slug: null };
export const ACCEPT = "application/pdf,.pdf,video/*,.mp4,.mov,.m4v,.webm,.srt,.vtt,.txt,.png,.svg,.jpg,.jpeg,.webp";
export const isPdfFile = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
/* An image dropped with a campaign's files is a logo: the print art comes as the PDF */
export const isLogo = (f: File) => !isPdfFile(f) && !isVideoFile(f) && !isScriptFile(f) && isLogoFile(f);
export const isUsableFile = (f: File) => isPdfFile(f) || isVideoFile(f) || isScriptFile(f) || isLogo(f);
/* What a file is to a campaign, and a one-line count of a set: "1 print PDF, 2 videos and 1 transcript" */
export const fileKind = (f: File) => (isPdfFile(f) ? "Print PDF" : isVideoFile(f) ? "Video" : isLogo(f) ? "Logo" : "Transcript");
const KINDS = [["Print PDF", "print PDF", "print PDFs"], ["Logo", "logo", "logos"], ["Video", "video", "videos"], ["Transcript", "transcript", "transcripts"]] as const;
export function filesSummary(files: File[]): string {
  const parts = KINDS.map(([k, one, many]) => { const n = files.filter((f) => fileKind(f) === k).length; return n ? `${n} ${n === 1 ? one : many}` : ""; }).filter(Boolean);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
export const fileSize = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);

/* The folder name until the details are confirmed: the print file's name says the most, then a story file's */
export function provisionalName(files: File[]): string {
  const f = files.find(isPdfFile) || files.find(isVideoFile) || files[0];
  return f ? prettyName(f.name) : "New campaign";
}

/* ---------- starting from a saved client, or an earlier campaign for the same client ---------- */

/* The client-level parts: name, brand, gift form, checkout, thank-you and payment. The copy, stories, mailer and
   QR code belong to the appeal and stay as these files made them. */
function adoptClient(d: Project, t: Config) {
  /* A logo or color read off the print art is a guess, and the client's own brand beats a guess */
  for (const p of Object.keys(d.filled || {})) if (p.startsWith("brand.") && d.filled![p] === "mailer") delete d.filled![p];
  const keep = Object.keys(d.filled || {}).map((p) => [p, structuredClone(getIn(d.config, p))] as const);
  copyClientParts(d.config, t);
  for (const [p, v] of keep) setIn(d.config, p, v); // what these files said wins: this appeal's amounts, a logo file
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/* "Hollowbrook Community Fund" -> "Hollowbrook"; short names stay whole */
function shortNameOf(name: string): string {
  const trimmed = name.replace(/\s+(community|fund|foundation|society|association|inc\.?|organization)(\s+(fund|foundation|inc\.?))*$/i, "").trim();
  if (trimmed.length <= 18) return trimmed || name;
  return name.split(" ")[0];
}
function siteUrl(s: string): string {
  const t = s.trim();
  if (!t) return "";
  try { return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).origin + "/"; } catch { return ""; }
}

/* ---------- the details, shared by both ways in ---------- */

type Source = FilledMarks[string];
interface Item { name: string; kind: "pdf" | "stories" | "logos"; state: "busy" | "done" | "error"; note: string }
/* `from` is "blank", "client:<saved client>" or an earlier campaign's slug */
interface Form { client: string; campaign: string; site: string; from: string }
type Found = Partial<Record<keyof Form, Source | "earlier" | "saved">>;
const FROM_LABEL: Record<string, string> = { mailer: "from the print PDF", "file name": "from the file name", website: "from the website", transcript: "from a transcript", "logo file": "from a logo file" };
const CLIENT = "client:";

/* "Hollowbrook Year-End 2026": the client's short name leads unless the campaign already says it */
const displayName = (client: string, campaign: string) => (norm(campaign).includes(norm(shortNameOf(client))) ? campaign : `${shortNameOf(client)} ${campaign}`);

/* The form's state: a field is filled by inference until someone types in it, and the client's saved brand (or
   an earlier campaign for the same client) is offered as the place to start from. */
function useDetails(slug: string | null) {
  const [form, setForm] = useState<Form>({ client: "", campaign: "", site: "", from: "blank" });
  const [found, setFound] = useState<Found>({});
  const [others, setOthers] = useState<ProjectSummary[]>([]);
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const edited = useRef(new Set<keyof Form>());
  const suggest = (k: keyof Form, v: string | null | undefined, from: Source | "earlier" | "saved") => {
    if (!v || edited.current.has(k)) return;
    setForm((f) => ({ ...f, [k]: v }));
    setFound((x) => ({ ...x, [k]: from }));
  };
  const set = (k: keyof Form, v: string) => { edited.current.add(k); setForm((f) => ({ ...f, [k]: v })); setFound((x) => ({ ...x, [k]: undefined })); };
  useEffect(() => {
    api.list().then((r) => setOthers(r.projects.filter((p) => p.slug !== slug))).catch(() => {});
    api.clients().then((r) => {
      setClients(r.clients);
      /* picked on the first page */
      const picked = r.clients.find((c) => c.slug === pendingClient.slug);
      pendingClient.slug = null;
      if (picked) { suggest("client", picked.name, "saved"); suggest("from", CLIENT + picked.slug, "saved"); }
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!form.client || edited.current.has("from")) return;
    const saved = clients.find((c) => sameName(c.name, form.client));
    const hit = saved ? null : others.find((p) => sameName(p.orgName, form.client));
    if (saved) suggest("from", CLIENT + saved.slug, "saved");
    else if (hit) suggest("from", hit.slug, "earlier");
  }, [form.client, others, clients]);
  return { form, found, others, clients, suggest, set, ready: !!form.client.trim() && !!form.campaign.trim() };
}

/* The client parts to start from, with their logos and other files copied into this campaign */
async function bringTemplate(slug: string, from: string): Promise<{ tpl: Config | null; assets: AssetInfo[] }> {
  if (from === "blank") return { tpl: null, assets: [] };
  if (from.startsWith(CLIENT)) { const r = await api.useClient(slug, from.slice(CLIENT.length)); return { tpl: r.config, assets: r.assets }; }
  const tpl = (await api.get(from)).config;
  const refs = clientFileRefs(tpl);
  return { tpl, assets: refs.length ? (await api.copyFiles(slug, { from, paths: refs })).assets : [] };
}

/* Write the confirmed details into a campaign. They were checked on this page, so they carry no tag. */
function applyDetails(d: Project, form: Form, tpl: Config | null) {
  const client = form.client.trim(), campaign = form.campaign.trim(), site = siteUrl(form.site);
  d.filled = { ...(d.filled || {}) };
  if (tpl) adoptClient(d, tpl);
  const same = tpl && sameName(tpl.org.name, client);
  d.config.org.name = client;
  d.config.org.shortName = same ? tpl!.org.shortName : shortNameOf(client);
  if (site) d.config.org.siteUrl = site;
  d.config.campaign.name = campaign;
  /* The lockup above the mail pieces starts as the two names, until someone writes a better one */
  if (/\[[^\]]+\]/.test(d.config.mailer.title) || !d.config.mailer.title.trim()) d.config.mailer.title = displayName(client, campaign);
  d.name = displayName(client, campaign);
  for (const path of ["org.name", "campaign.name", "org.siteUrl"]) delete d.filled![path];
}

function DetailsForm({ d }: { d: ReturnType<typeof useDetails> }) {
  const { form, found, others, clients, set } = d;
  const tag = (k: keyof Form) => {
    const f = found[k];
    if (!f) return null;
    /* a green check marks an answer the files gave; where it came from is in the tooltip */
    const why = f === "saved" ? "A saved client" : f === "earlier" ? "Same client as an earlier campaign" : `Filled ${FROM_LABEL[f]}`;
    return <span className="found" role="img" aria-label={why} title={why}>{Icon.check}</span>;
  };
  return (
    <div className="start-form">
      <Row label="Client" hint={tag("client")}>
        <input className="inp" value={form.client} onChange={(e) => set("client", e.target.value)} placeholder="The organization’s name" aria-label="Client" />
      </Row>
      <Row label="Campaign" hint={tag("campaign")}>
        <input className="inp" value={form.campaign} onChange={(e) => set("campaign", e.target.value)} placeholder="The appeal’s name, like Year-End 2026" aria-label="Campaign" />
      </Row>
      <Row label="Client website" hint={tag("site")}>
        <input className="inp mono" value={form.site} onChange={(e) => set("site", e.target.value)} placeholder="https://client.org" aria-label="Client website" />
      </Row>
      <Row label="Start from" hint={tag("from")}>
        <select className="sel" value={form.from} onChange={(e) => set("from", e.target.value)} aria-label="Start from">
          <option value="blank">{WEB ? "A new client" : "A new client: read the brand from the website"}</option>
          {clients.length > 0 && <optgroup label="Saved clients">
            {clients.map((c) => <option key={c.slug} value={CLIENT + c.slug}>{c.name}</option>)}
          </optgroup>}
          {others.length > 0 && <optgroup label="Earlier campaigns">
            {others.map((p) => <option key={p.slug} value={p.slug}>The client’s brand from “{p.name}”</option>)}
          </optgroup>}
        </select>
      </Row>
      <p className="muted start-note">{form.from === "blank"
        ? form.site.trim() && !WEB ? "Next, Autofill reads the website for logos, colors and links, for you to review." : WEB ? "The logo and main color come from the print PDF and any logo files. Check them in the Client brand step." : "Without a website, add the logos and colors in the Client brand step."
        : `Uses ${form.from.startsWith(CLIENT) ? "the saved client’s" : "that campaign’s"} logos, colors, gift form, checkout, thank-you and payment page. The copy, stories and mailer stay this campaign’s own.`}</p>
    </div>
  );
}

/* ---------- no files yet: just the details. The campaign is made once it has a name. ---------- */

export function StartBlank({ toast }: { toast: (m: string) => void }) {
  const d = useDetails(null);
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    if (!d.ready) return;
    setBusy(true);
    try {
      const p = await api.create({ name: displayName(d.form.client.trim(), d.form.campaign.trim()), from: "blank" });
      const { tpl } = await bringTemplate(p.slug, d.form.from);
      applyDetails(p, d.form, tpl);
      await api.save(p);
      const site = siteUrl(d.form.site);
      if (!tpl && site && !WEB) pendingSite.set(p.slug, site);
      location.hash = `/p/${encodeURIComponent(p.slug)}/brand`;
    } catch (e: any) { toast(e.message); setBusy(false); }
  };
  return (
    <div className="home">
      <DitherFog className="fog" />
      <main className="home-in start">
        <p className="eyebrow">RKD Group // IG Configurator // New campaign</p>
        <h1 className="h-sm">About this campaign</h1>
        <p className="sub">Name the client and the campaign. The print PDF and story files can come later, in the editor’s Autofill.</p>
        <DetailsForm d={d} />
        <div className="start-actions">
          <a className="btn ghost" href="#/">Back</a>
          <span className="spacer" />
          <button className="btn primary lg" disabled={!d.ready || busy} onClick={finish}>{busy ? "Opening…" : "Open the campaign"}<span className="arr" aria-hidden="true">→</span></button>
        </div>
      </main>
    </div>
  );
}

/* ---------- with files: read them, then confirm what they say ---------- */

export function Start({ go }: { go: (step?: "brand") => void }) {
  const ed = useEd();
  const { slug } = ed;
  const d = useDetails(slug);
  const { suggest } = d;
  const [items, setItems] = useState<Item[]>([]);
  const [job, setJob] = useState<any>(null);
  const [reading, setReading] = useState(0);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const note = (name: string, patch: Partial<Item>) => setItems((l) => l.map((i) => (i.name === name ? { ...i, ...patch } : i)));
  /* The list shows once the files have filled something, and stays while its values are edited */
  const filledCount = Object.keys(ed.project.filled || {}).length;
  const [hasReview, setHasReview] = useState(false);
  useEffect(() => { if (filledCount) setHasReview(true); }, [filledCount]);

  const read = async (files: File[]) => {
    const pdfs = files.filter(isPdfFile), story = files.filter((f) => isVideoFile(f) || isScriptFile(f)), logos = files.filter(isLogo);
    const skipped = files.length - pdfs.length - story.length - logos.length;
    if (skipped) ed.toast(`${skipped} ${skipped === 1 ? "file was" : "files were"} skipped. Instagive takes a print PDF, logos, videos and transcripts.`);
    const logoLabel = logos.length === 1 ? logos[0].name : `${logos.length} logo files`;
    setItems((l) => [
      ...l,
      ...pdfs.map((f): Item => ({ name: f.name, kind: "pdf", state: "busy", note: "Reading the pages…" })),
      ...(logos.length ? [{ name: logoLabel, kind: "logos", state: "busy", note: "Reading…" } as Item] : []),
      ...(story.length ? [{ name: storyLabel(story), kind: "stories", state: "busy", note: "Reading…" } as Item] : []),
    ]);
    setReading((n) => n + pdfs.length + (story.length ? 1 : 0) + (logos.length ? 1 : 0));

    const readPdfs = async () => {
      for (const f of pdfs) {
        try {
          const { pages, source } = await importMailerPdf(ed, f, setJob);
          setJob(null);
          const m = scanMailer(pages);
          const fills = mailerFills(m);
          const n = applyFills(ed, fills, "mailer");
          const org = guessOrg(pages.map((p) => p.text), m.url);
          suggest("client", org, "mailer");
          suggest("campaign", campaignFromFile(f.name, org), "file name");
          suggest("site", m.url ? siteUrl(m.url) : null, "mailer");
          /* the logo and main color come off the art itself; without them the page still works */
          const brand = await brandFromPdf(ed, source, org).catch(() => [] as string[]);
          const got = [...brand, ...fills.filter((x) => !x.offByDefault).map((x) => x.label.toLowerCase())];
          note(f.name, { state: "done", note: `${pages.length} ${pages.length === 1 ? "page" : "pages"} on the desk${n || brand.length ? `; ${listOf(got)} filled in` : ""}` });
        } catch (e: any) { setJob(null); note(f.name, { state: "error", note: e.message }); }
        setReading((x) => x - 1);
      }
    };
    const readLogos = async () => {
      if (!logos.length) return;
      try {
        const got = await addLogoFiles(ed, logos);
        note(logoLabel, got.length ? { state: "done", note: `Set as the ${listOf(got)}` } : { state: "error", note: "Not used: the logo slots are already filled. Swap one in on the Details page." });
      } catch (e: any) { note(logoLabel, { state: "error", note: e.message }); }
      setReading((x) => x - 1);
    };
    const readStories = async () => {
      if (!story.length) return;
      const label = storyLabel(story);
      try {
        const r = await addStoryFiles(ed, story, 0, (s) => s && note(label, { note: s }));
        note(label, { state: "done", note: `${r.stories} ${r.stories === 1 ? "story" : "stories"} filled${r.videos ? `; ${r.videos === 1 ? "the video keeps" : "the videos keep"} processing in the editor` : ""}` });
      } catch (e: any) { note(label, { state: "error", note: e.message }); }
      setReading((x) => x - 1);
    };
    await Promise.all([readPdfs(), readStories(), readLogos()]);
  };

  useEffect(() => {
    const f = pendingFiles.get(slug);
    if (f) { pendingFiles.delete(slug); read(f); }
  }, []);

  const finish = async () => {
    if (!d.ready) return;
    setBusy(true);
    try {
      const { tpl, assets } = await bringTemplate(slug, d.form.from);
      if (assets.length) ed.patchQuiet((p) => { for (const a of assets) p.assets[a.path] = a; });
      ed.update((p) => applyDetails(p, d.form, tpl));
      go("brand");
      /* A new client's website gives the brand: logos, colors, type and links, for review */
      const site = siteUrl(d.form.site);
      if (!tpl && site && !WEB) ed.autofill("website", site);
    } catch (e: any) { ed.toast(e.message); setBusy(false); }
  };

  const discard = async () => {
    if (!confirm(`Discard “${ed.project.name}”? It moves to projects/.trash, so you can restore it from there.`)) return;
    await api.remove(slug).catch(() => {});
    location.hash = "/";
  };

  return (
    <div className="home" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => { if (!e.relatedTarget) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); read([...e.dataTransfer.files]); }}>
      <DitherFog className="fog" />
      <main className="home-in start">
        <p className="eyebrow">RKD Group // IG Configurator // New campaign</p>
        <h1 className="h-sm">About this campaign</h1>
        <p className="sub">{items.length
          ? "Here’s what the files say. Check it once here, change anything that’s off, then open the campaign."
          : "Name the client and the campaign, and add the print PDF, logos and story files when you have them."}</p>

        {items.length > 0 && <ul className="start-files">
          {items.map((i) => (
            <li key={i.name} className={i.state}>
              <span className="ic">{i.state === "busy" ? <i className="spin" /> : i.state === "error" ? Icon.warn : Icon.check}</span>
              <span><b>{i.name}</b><small>{i.note}</small></span>
            </li>
          ))}
        </ul>}
        {job && <div className="start-job"><JobView job={job} /></div>}

        <DetailsForm d={d} />

        {reading === 0 && hasReview && (
          <section className="start-review" aria-label="Read from the files">
            <h2>Read from the files</h2>
            <ReviewList />
          </section>
        )}

        <div className="start-actions">
          <button className="btn ghost" onClick={discard}>Discard</button>
          <label className="btn">Add files<input type="file" multiple accept={ACCEPT} hidden onChange={(e) => { read([...(e.target.files || [])]); e.target.value = ""; }} /></label>
          <span className="spacer" />
          <button className="btn primary lg" disabled={!d.ready || busy || reading > 0} onClick={finish}>
            {reading > 0 ? "Reading the files…" : busy ? "Opening…" : "Open the campaign"}<span className="arr" aria-hidden="true">→</span>
          </button>
        </div>
        {drag && <div className="drop-veil">Drop to add these files</div>}
      </main>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="lbl">{label}{hint}</span>{children}</label>;
}
const storyLabel = (files: File[]) => {
  const v = files.filter(isVideoFile).length, t = files.length - v;
  return [v && `${v} ${v === 1 ? "video" : "videos"}`, t && `${t} ${t === 1 ? "transcript" : "transcripts"}`].filter(Boolean).join(" and ");
};
const listOf = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
