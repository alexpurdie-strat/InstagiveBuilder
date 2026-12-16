/* Live validation (blueprint §14.2, plus the copy and design guardrails in §12).
   Three levels: "error" is broken and needs fixing, "warn" is still to do before the page ships, and "info" is a
   note that is fine to leave (the page has a fallback). Only the first two count on the rail and the checklist. */
import { storyLabels, type Config, type Project, type StepId } from "./schema.ts";
import { contrast, resolveColors } from "./color.ts";
import { stripTags } from "./rich.ts";
import { fitFindings, fitWhere } from "./fit.ts";

export type Level = "error" | "warn" | "info";
/* size: for something the fit check found, the first size it shows at, so the preview can go there */
export interface Issue { level: Level; step: StepId; path: string; msg: string; size?: [number, number] }

export const storyStep = (setIdx: number, storyIdx: number): StepId => `story:${setIdx}:${storyIdx}`;

export function titleText(s: { lead: string; name: string }) {
  return [s.lead?.trim(), stripTags(s.name || "").trim()].filter(Boolean).join(" ");
}

export function validate(project: Project): Issue[] {
  const c: Config = project.config;
  const out: Issue[] = [];
  const add = (level: Level, step: StepId, path: string, msg: string) => out.push({ level, step, path, msg });

  /* Organization and brand */
  if (!c.org.name.trim()) add("error", "brand", "org.name", "The organization needs a name.");
  else if (c.org.name.length > 24) add("info", "brand", "org.name", `Org name is ${c.org.name.length} characters; about 24 fit the story header. The fit check measures it.`);
  if (!c.brand.logoColor) add("warn", "brand", "brand.logoColor", "Upload a color logo for the donation page.");
  if (!c.brand.mark) add("info", "brand", "brand.mark", "No compact mark, so the story header shows the name on its own.");
  if (c.mailer.enabled && c.mailer.splash && !c.brand.logoWhite)
    add("info", "brand", "brand.logoWhite", c.brand.logoColor ? "No white logo, so the mailer splash shows the color logo on white." : "No logo yet, so the mailer opens without a splash.");
  const col = resolveColors(c);
  const onP = contrast("#FFFFFF", col.primary);
  if (onP < 3) add("error", "brand", "brand.colors.primary", `White on the primary is ${onP.toFixed(2)}:1. The Give label needs 3:1 at 18px bold (4.5:1 at 16px).`);
  else if (onP < 4.5) add("warn", "brand", "brand.colors.primary", `White on the primary is ${onP.toFixed(2)}:1: fine at 18px bold, short of 4.5:1 for the 16px compact label.`);
  const lk = contrast(col.link, "#FFFFFF");
  if (lk < 4.5) add("error", "brand", "brand.colors.link", `Link color on white is ${lk.toFixed(2)}:1; it needs 4.5:1.`);
  const em = contrast(col.emphasis, col.desk);
  if (em < 3) add("warn", "brand", "brand.colors.emphasis", `Emphasis words on the desk are ${em.toFixed(2)}:1; large text needs 3:1.`);

  /* Campaign */
  if (!c.campaign.name.trim()) add("error", "campaign", "campaign.name", "The campaign needs a name.");
  if (c.campaign.body.length > 300) add("warn", "campaign", "campaign.body", `Body is ${c.campaign.body.length} characters; about 300 fit the desktop gift column.`);
  if ((c.campaign.headline.match(/<em>/g) || []).length > 1) add("warn", "campaign", "campaign.headline", "Use one emphasis in the headline.");
  if (!c.campaign.appealCode.trim()) add("info", "campaign", "campaign.appealCode", "No appeal code: gifts won't be tied to the mailing.");

  /* Give button */
  if (c.cta.title.length > 22) add("error", "cta", "cta.title", `Give label is ${c.cta.title.length} characters; 22 fit on one line in the 260px column.`);
  if (!c.cta.title.trim()) add("error", "cta", "cta.title", "The Give button needs a label.");

  /* Stories */
  if (!c.storySets.length) add("error", "publish", "storySets", "Add a story set.");
  if (c.storySets.length > 1 && !c.build.reviewToggle) add("info", "publish", "build.reviewToggle", `Only “${c.storySets[0]?.title}” ships: the review toggle is off.`);
  const ids = new Set<string>();
  c.storySets.forEach((set, si) => {
    const n = set.stories.length;
    if (!n) add("error", storyStep(si, 0), `storySets.${si}`, `“${set.title}” has no stories.`);
    else if (n > 6) add("error", storyStep(si, 6), `storySets.${si}`, `“${set.title}” has ${n} stories; 6 is the limit.`);
    set.stories.forEach((s, i) => {
      const step = storyStep(si, i), p = `storySets.${si}.stories.${i}`;
      const label = `Story ${i + 1}`;
      if (ids.has(s.id)) add("error", step, p + ".id", `${label}: duplicate id “${s.id}”.`);
      ids.add(s.id);
      const t = titleText(s);
      if (!stripTags(s.name).trim()) add("error", step, p + ".name", `${label}: add a title.`);
      if (t.length > 80) add("error", step, p + ".name", `${label}: title is ${t.length} characters; about 80 is the fit limit at 760×600.`);
      else if (t.length > 60) add("warn", step, p + ".name", `${label}: title is ${t.length} characters; keep it under 60.`);
      if (s.ring.length > 12) add("error", step, p + ".ring", `${label}: circle label is ${s.ring.length} characters; 12 max.`);
      if (s.label.length > 28) add("warn", step, p + ".label", `${label}: header label is ${s.label.length} characters and will be cut off after about 28.`);
      if (storyLabels(s, i).cut) add("info", step, p + ".label", `${label}: the header line is the title, cut short to fit. Write a shorter one under More options.`);
      if (!s.video && !s.placeholder) add("error", step, p + ".video", `${label}: upload a video or mark it as a placeholder.`);
      if (!s.video && s.placeholder) add("warn", step, p + ".placeholder", `${label}: add the video. Until then it shows as a placeholder card.`);
      if (s.source?.probe) {
        const r = s.source.probe.width / s.source.probe.height;
        if (Math.abs(r / 0.5625 - 1) > 0.02) add("warn", step, p + ".video", `${label}: the source is ${s.source.probe.width}×${s.source.probe.height}, not 9:16. It was center-cropped.`);
      }
      if (s.dur > 120000) add("warn", step, p + ".dur", `${label} runs ${(s.dur / 1000).toFixed(0)} s; keep stories under 2 minutes.`);
      if (s.cta.length > 60) add("warn", step, p + ".cta", `${label}: the Give sub-line override is long; it wraps on phones.`);
    });
  });

  /* Donation page */
  const a = c.donate.amounts;
  if (a.some((v) => !(v > 0))) add("error", "donate", "donate.amounts", "Amounts must be positive numbers.");
  if (a.length < 3 || a.length > 9) add("error", "donate", "donate.amounts", `${a.length} amounts: use 3, 6 or 9 (six keeps the approved 3×2 grid).`);
  else if (a.length !== 6) add("info", "donate", "donate.amounts", `${a.length} amounts: six keeps the 3×2 grid and the one-row desktop step.`);
  if (a.some((v, i) => i && v > a[i - 1])) add("warn", "donate", "donate.amounts", "Order amounts high to low, as in the approved design.");
  if (c.donate.preselect != null) {
    if (!a.includes(c.donate.preselect)) add("error", "donate", "donate.preselect", "The preselected amount isn't one of the amounts.");
    else add("info", "donate", "donate.preselect", "Default rule: nothing preselected and the field starts empty.");
  }
  if (!c.donate.frequencies.once && !c.donate.frequencies.monthly) add("error", "donate", "donate.frequencies", "Turn on at least one frequency.");
  if (!(c.donate.minimum > 0)) add("error", "donate", "donate.minimum", "The minimum must be above zero.");
  [...c.donate.links, ...c.donate.help].forEach((l, i) => {
    if (!l.url.trim()) add("warn", "donate", "donate.links", `Link “${l.label || i + 1}” has no URL.`);
  });
  if (!c.donate.checkoutMethods.applePay && !c.donate.checkoutMethods.card)
    add("error", "checkout", "donate.checkoutMethods", "Checkout needs at least one payment method.");
  if (c.payment.mode === "redirect" && !/^https?:\/\//.test(c.payment.url)) add("error", "checkout", "payment.url", "The payment hand-off needs a URL.");
  if (c.payment.mode === "redirect" && /prototype/i.test(c.checkout.fine)) add("warn", "checkout", "checkout.fine", "Remove the “prototype” fine print now that payments hand off.");

  /* Mailer and QR */
  if (c.mailer.enabled) {
    if (!c.mailer.pieces.length) add("warn", "mailer", "mailer.pieces", "The mailer view has no pieces yet: import the print PDF or add art.");
    else if (!c.mailer.pieces.some((p) => p.qr)) add("warn", "mailer", "mailer.pieces", "No piece has a QR hotspot.");
    c.mailer.pieces.forEach((p, i) => {
      if (!p.alt.trim()) add("warn", "mailer", `mailer.pieces.${i}.alt`, `${p.name || "Piece " + (i + 1)}: add alt text describing the printed copy.`);
      if (p.x + p.w > c.mailer.desk.width + 0.5 || p.y + p.h > c.mailer.desk.height + 0.5) add("warn", "mailer", `mailer.pieces.${i}`, `${p.name}: runs off the desk.`);
    });
  }
  /* The builder makes the code by itself once the published URL is real, so a missing or old code is only a to-do then */
  const urlSet = isPublishedUrl(c.build.baseUrl);
  if (!/^https?:\/\/[^\s]+$/.test(c.build.baseUrl)) add("error", "qr", "build.baseUrl", "Set the published URL the QR code opens.");
  if (urlSet && c.qr.url && c.qr.url !== c.build.baseUrl) add("warn", "qr", "qr.url", "The QR code encodes an old URL. Regenerate it.");
  if (urlSet && !c.qr.file) add("warn", "qr", "qr.file", "Generate the QR code.");
  if (c.qr.version && c.qr.version > 3) add("warn", "qr", "qr.version", `The URL needs QR version ${c.qr.version} (${17 + 4 * c.qr.version}×${17 + 4 * c.qr.version}); a shorter URL fits version 3 (29×29) at level L.`);

  /* Unfinished copy: [bracketed] placeholders, lorem ipsum, example.org links. Donors would see these. */
  const PH = /\[[^\]]+\]|lorem ipsum/i;
  const copy: [StepId, string, string, string][] = [
    ["campaign", "campaign.name", "campaign name", c.campaign.name],
    ["campaign", "campaign.headline", "headline", c.campaign.headline],
    ["campaign", "campaign.body", "body", c.campaign.body],
    ["campaign", "campaign.match.text", "match line", c.campaign.match.enabled ? c.campaign.match.text : ""],
    ["cta", "cta.title", "title", c.cta.title],
    ["cta", "cta.subtitle", "sub-line", c.cta.subtitle],
    ["checkout", "checkout.fine", "fine print", c.checkout.fine],
    ["thanks", "thanks.body", "body", c.thanks.body],
    ["thanks", "thanks.signoff", "sign-off", c.thanks.signoff.join(" ")],
    ["thanks", "thanks.title", "title", c.thanks.title],
    /* a mailer with no pieces yet is already one to-do */
    ["mailer", "mailer.title", "title", c.mailer.enabled && c.mailer.pieces.length ? c.mailer.title : ""],
  ];
  c.storySets.forEach((set, si) => set.stories.forEach((s, i) => {
    /* A story with no video yet is already one to-do; its placeholder words aren't counted on top of that */
    if (!s.video) return;
    const p = `storySets.${si}.stories.${i}`, step = storyStep(si, i);
    copy.push([step, p + ".name", "title", `${s.lead} ${s.name}`],
      [step, p + ".meta", "credit line", s.meta], [step, p + ".captions", "captions", s.captions.map((x) => x[1]).join(" ")]);
  }));
  /* One to-do per step, naming the fields, shown under the first of them */
  const unfinished = new Map<StepId, { path: string; labels: string[] }>();
  for (const [step, path, label, text] of copy) {
    if (!PH.test(stripTags(text || ""))) continue;
    const g = unfinished.get(step) || { path, labels: [] };
    g.labels.push(label);
    unfinished.set(step, g);
  }
  for (const [step, g] of unfinished) {
    const story = /^story:\d+:(\d+)$/.exec(step);
    const names = g.labels.length < 2 ? g.labels.join("") : `${g.labels.slice(0, -1).join(", ")} and ${g.labels[g.labels.length - 1]}`;
    add("warn", step, g.path, `${story ? `Story ${Number(story[1]) + 1}: replace` : "Replace"} the placeholder copy in the ${names}.`);
  }
  const links: [StepId, string, string][] = [
    ["brand", "org.siteUrl", c.org.siteUrl], ["checkout", "payment.url", c.payment.mode === "redirect" ? c.payment.url : ""],
    ...c.donate.links.map((l): [StepId, string, string] => ["donate", "donate.links", l.url]),
    ...c.donate.help.map((l): [StepId, string, string] => ["donate", "donate.links", l.url]),
  ];
  const exampleLink = links.find(([, , u]) => /\bexample\.(org|com|github\.io)\b/.test(u));
  if (exampleLink) add("warn", exampleLink[0], exampleLink[1], "Some links still point at example.org. Use the client's URLs.");
  if (/\bexample\.github\.io\b/.test(c.build.baseUrl)) add("warn", "qr", "build.baseUrl", "The published URL is still the example. Set where this campaign will live.");


  /* What the fit check found, one to-do per problem, on the step that fixes it */
  for (const f of fitFindings(project.qa)) {
    const story = f.story != null && c.storySets[0]?.stories[f.story] ? f.story : null;
    const sp = `storySets.0.stories.${story ?? 0}`;
    let step: StepId = "publish", path = "qa";
    if (f.code === "cta-wraps") { step = "cta"; path = "cta.title"; }
    else if (f.code === "panel-overflow") { step = "donate"; path = "donate.amounts"; }
    else if (f.code === "rings") { step = storyStep(0, 0); path = sp + ".ring"; }
    else if (f.code === "cta-overlap" && story == null) { step = "cta"; path = "cta.subtitle"; }
    else if (story != null) {
      step = storyStep(0, story);
      path = sp + (f.code === "label-cut" ? ".label" : f.code === "cta-overlap" ? ".cta" : ".name");
    }
    out.push({ level: f.level, step, path, msg: `${f.msg} ${fitWhere(f.sizes)}`, size: f.sizes[0] });
  }
  return out;
}

/* What a step is called in the checklist and in the export report */
const STEP_NAMES: Record<string, string> = {
  brand: "Client brand", campaign: "Campaign", mailer: "Mailer", qr: "QR code", cta: "Give button",
  donate: "Gift page", checkout: "Checkout", thanks: "Thank-you", publish: "Export",
};
export const stepName = (s: string) => STEP_NAMES[s] || (s.startsWith("story:") ? `Story ${Number(s.split(":")[2]) + 1}` : s);
/* An issue's message without the “Story 2: ” it may start with, for rows that already name the step */
export const plainMsg = (i: Issue) => { const m = i.msg.replace(/^Story \d+: /, ""); return m === i.msg ? m : m[0].toUpperCase() + m.slice(1); };

/* A real web address for the campaign, not the example the blank config starts with */
export const isPublishedUrl = (url: string) => /^https?:\/\/[^\s]+$/.test(url) && !/\bexample\.(org|com|github\.io)\b/.test(url);

/* Which journey step edits a config path */
export function stepForPath(path: string): StepId {
  const m = /^storySets\.(\d+)\.stories\.(\d+)/.exec(path);
  if (m) return storyStep(Number(m[1]), Number(m[2]));
  const head = path.split(".")[0];
  const map: Record<string, StepId> = {
    org: "brand", brand: "brand", campaign: "campaign", cta: "cta", donate: "donate", checkout: "checkout", payment: "checkout",
    thanks: "thanks", mailer: "mailer", qr: "qr", build: path === "build.baseUrl" ? "qr" : "publish",
  };
  return map[head] || "publish";
}

export function countBy(issues: Issue[]) {
  return {
    error: issues.filter((i) => i.level === "error").length,
    warn: issues.filter((i) => i.level === "warn").length,
    info: issues.filter((i) => i.level === "info").length,
  };
}
