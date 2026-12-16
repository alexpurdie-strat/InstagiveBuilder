/* Live validation (blueprint §14.2, plus the copy and design guardrails in §12). */
import type { Config, Project, StepId } from "./schema.ts";
import { contrast, resolveColors } from "./color.ts";
import { stripTags } from "./rich.ts";

export type Level = "error" | "warn" | "info";
export interface Issue { level: Level; step: StepId; path: string; msg: string }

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
  else if (c.org.name.length > 24) add("warn", "brand", "org.name", `Org name is ${c.org.name.length} characters; about 24 fit the story header.`);
  if (!c.brand.logoColor) add("warn", "brand", "brand.logoColor", "Upload a color logo for the donation page.");
  if (!c.brand.mark) add("warn", "brand", "brand.mark", "Upload a compact mark for the story header.");
  if (c.mailer.enabled && c.mailer.splash && !c.brand.logoWhite) add("warn", "brand", "brand.logoWhite", "The mailer splash needs a white (reversed) logo.");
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
  if (!c.campaign.appealCode.trim()) add("warn", "campaign", "campaign.appealCode", "No appeal code: gifts won't be tied to the mailing.");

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
      if (!stripTags(s.name).trim()) add("error", step, p + ".name", `${label}: the title needs its colored words.`);
      if (t.length > 80) add("error", step, p + ".name", `${label}: title is ${t.length} characters; about 80 is the fit limit at 760×600.`);
      else if (t.length > 60) add("warn", step, p + ".name", `${label}: title is ${t.length} characters; keep it under 60.`);
      if (s.ring.length > 12) add("error", step, p + ".ring", `${label}: circle label is ${s.ring.length} characters; 12 max.`);
      if (!s.ring.trim()) add("warn", step, p + ".ring", `${label}: add a circle label.`);
      if (s.label.length > 28) add("warn", step, p + ".label", `${label}: header label is ${s.label.length} characters and will be cut off after about 28.`);
      if (!s.video && !s.placeholder) add("error", step, p + ".video", `${label}: upload a video or mark it as a placeholder.`);
      if (!s.video && s.placeholder) add("warn", step, p + ".placeholder", `${label} is still a placeholder.`);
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
  else if (a.length !== 6) add("warn", "donate", "donate.amounts", `${a.length} amounts: six keeps the 3×2 grid and the one-row desktop step.`);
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
  if (!/^https?:\/\/[^\s]+$/.test(c.build.baseUrl)) add("error", "qr", "build.baseUrl", "Set the published URL the QR code opens.");
  if (c.qr.url && c.qr.url !== c.build.baseUrl) add("warn", "qr", "qr.url", "The QR code encodes an old URL. Regenerate it.");
  if (!c.qr.file) add("warn", "qr", "qr.file", "Generate the QR code.");
  if (c.qr.version && c.qr.version > 3) add("warn", "qr", "qr.version", `The URL needs QR version ${c.qr.version} (${17 + 4 * c.qr.version}×${17 + 4 * c.qr.version}); a shorter URL fits version 3 (29×29) at level L.`);

  /* Unfinished copy: [bracketed] placeholders, lorem ipsum, example.org links. Donors would see these. */
  const PH = /\[[^\]]+\]|lorem ipsum/i;
  const copy: [StepId, string, string, string][] = [
    ["campaign", "campaign.name", "Campaign name", c.campaign.name],
    ["campaign", "campaign.headline", "Headline", c.campaign.headline],
    ["campaign", "campaign.body", "Body", c.campaign.body],
    ["campaign", "campaign.match.text", "Match line", c.campaign.match.enabled ? c.campaign.match.text : ""],
    ["cta", "cta.title", "Give label", c.cta.title],
    ["cta", "cta.subtitle", "Give sub-line", c.cta.subtitle],
    ["checkout", "checkout.fine", "Fine print", c.checkout.fine],
    ["thanks", "thanks.title", "Thank-you title", c.thanks.title],
    ["thanks", "thanks.body", "Thank-you body", c.thanks.body],
    ["thanks", "thanks.signoff", "Sign-off", c.thanks.signoff.join(" ")],
    ["mailer", "mailer.title", "Mailer title", c.mailer.enabled ? c.mailer.title : ""],
  ];
  c.storySets.forEach((set, si) => set.stories.forEach((s, i) => {
    const p = `storySets.${si}.stories.${i}`, step = storyStep(si, i);
    copy.push([step, p + ".lead", `Story ${i + 1} lead`, s.lead], [step, p + ".name", `Story ${i + 1} title`, s.name],
      [step, p + ".meta", `Story ${i + 1} credit`, s.meta], [step, p + ".captions", `Story ${i + 1} captions`, s.captions.map((x) => x[1]).join(" ")]);
  }));
  for (const [step, path, label, text] of copy) {
    const m = PH.exec(stripTags(text || ""));
    if (m) add("warn", step, path, `${label} still has placeholder copy (“${m[0].length > 40 ? m[0].slice(0, 40) + "…" : m[0]}”).`);
  }
  const links: [StepId, string, string][] = [
    ["brand", "org.siteUrl", c.org.siteUrl], ["checkout", "payment.url", c.payment.mode === "redirect" ? c.payment.url : ""],
    ...c.donate.links.map((l): [StepId, string, string] => ["donate", "donate.links", l.url]),
    ...c.donate.help.map((l): [StepId, string, string] => ["donate", "donate.links", l.url]),
  ];
  const exampleLink = links.find(([, , u]) => /\bexample\.(org|com|github\.io)\b/.test(u));
  if (exampleLink) add("warn", exampleLink[0], exampleLink[1], "Some links still point at example.org. Use the client's URLs.");
  if (/\bexample\.github\.io\b/.test(c.build.baseUrl)) add("warn", "qr", "build.baseUrl", "The published URL is still the example. Set where this campaign will live.");

  /* Autofilled values no one has checked yet, one warning per step */
  const byStep = new Map<StepId, string[]>();
  for (const [path, from] of Object.entries(project.filled || {})) {
    const step = stepForPath(path);
    byStep.set(step, [...(byStep.get(step) || []), from]);
  }
  for (const [step, froms] of byStep) {
    const src = [...new Set(froms)].join(" and ");
    add("warn", step, `filled:${step}`, `${froms.length} value${froms.length === 1 ? "" : "s"} filled from the ${src} still need${froms.length === 1 ? "s" : ""} a check.`);
  }

  /* Fit check results from the last QA run */
  project.qa?.results.forEach((r) => r.issues.forEach((iss) =>
    add(iss.level, "publish", "qa", `${r.w}×${r.h}: ${iss.msg}`)));
  return out;
}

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
