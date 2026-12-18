/* Instagive configuration schema.
   Everything a brand or campaign changes (blueprint §4). The runtime (runtime/instagive.js) reads this object,
   the builder edits it, and the server stores it in projects/<slug>/project.json.
   Asset fields hold paths relative to the project folder (for example "assets/brand/logo.png"); the runtime
   prefixes them with its asset base and the build's version tag. */

import { stripTags } from "./rich.ts";

export type RichText = string; // may contain <em>…</em> (rendered upright in the emphasis color)

export interface Link { label: string; url: string }
export interface Placeholder { visual: string; audio: string }
export type Caption = [number, string]; // [ms, text]

export interface VideoProbe {
  codec: string; width: number; height: number; pixFmt: string; duration: number; // seconds
  hasAudio: boolean; audioCodec?: string; sizeBytes?: number;
}

export interface ProcessInfo {
  at: string;               // ISO time
  output: VideoProbe;       // the delivered file
  reencoded: boolean;
  trimmedFrom: number;      // seconds
  loudness?: { inputI: number; inputTP: number; outputI?: number; outputTP?: number } | null;
  notes: string[];
}

export interface Story {
  id: string;
  ring: string;             // circle label, 12 chars max ("" = follow the title, see storyLabels)
  label: string;            // header line under the brand name, ~28 chars ("" = follow the title)
  lead: string;             // white start of the title (optional)
  name: RichText;           // colored end of the title
  meta: string;             // credit line
  video: string | null;     // processed asset path
  poster: string | null;
  dur: number;              // ms; read from the video once processed
  startAt: number;          // seconds, trimmed at transcode time
  cta: string;              // per-story override of the Give sub-line ("" = global)
  captions: Caption[];      // only for clean footage or placeholders
  transcript?: string;      // what's said in the story, kept for title ideas (not exported)
  placeholder: Placeholder | null;
  source: { file: string; name: string; probe?: VideoProbe } | null; // original upload, kept for reprocessing
  processing: ProcessInfo | null;
}

export interface StorySet { id: string; title: string; stories: Story[] }

/* Button corners: one choice for the whole page. `r` is the radius of a button in px, `inner` that of the arrow box
   inside the Give button. runtime/instagive.css carries the same numbers, under :root[data-corners]. */
export type Corners = "sharp" | "soft" | "rounded";
export const CORNERS: { id: Corners; label: string; r: number; inner: number }[] = [
  { id: "sharp", label: "Sharp", r: 4, inner: 2 },
  { id: "soft", label: "Soft", r: 12, inner: 5 },
  { id: "rounded", label: "Rounded", r: 999, inner: 999 },
];
export const cornersOf = (c: Config) => CORNERS.find((k) => k.id === c.cta?.corners) ?? CORNERS[0];

export interface QrSpot { left: number; top: number; width: number; height: number } // % of the piece

export interface Piece {
  id: string;
  name: string;             // "Letter, front"
  img: string;              // asset path (with the QR burned in when placed)
  imgSource: string | null; // the art before the QR was placed
  pxW: number; pxH: number; // pixel size of img
  alt: string;              // describes the printed copy
  text?: string;            // the printed text read from the PDF (builder only, not exported)
  w: number; h: number;     // true size, inches
  x: number; y: number;     // position on the desk, inches
  rot: number;              // degrees
  rotMobile: number;        // degrees, phone stack
  z: number;
  group: number;            // lay-down group (0 = A, 1 = B, …)
  order: number;            // order inside the group
  zoomWidth: number;        // px, full-size viewer width
  qr: QrSpot | null;        // hotspot over the printed QR (opens the stories)
}

export interface Colors {
  primary: string; emphasis: string; link: string; tint: string;
  ink: string; body: string; gray: string; line: string; desk: string;
}

export interface Strings {
  tapHint: string; soundOn: string; mute: string; pause: string; play: string;
  prev: string; next: string; backToMailer: string; newTag: string; amountError: string;
  otherAmount: string; theirName: string; dedicate: string; donate: string; donateAmount: string;
  monthly: string; perMonth: string; perMonthLong: string; appealLabel: string; appealWhat: string;
  receiptGift: string; receiptMethod: string; receiptAppeal: string; closeCheckout: string;
  placeholder: string; visual: string; audio: string; scriptAsCaptions: string; watchStory: string;
  openFull: string; close: string; prevPiece: string; nextPiece: string; storyOption: string; option: string;
  give: string; howOften: string; giftAmount: string; expressAria: string; stepThrough: string;
  printedMailer: string; qrAlt: string; qrHit: string; amountAria: string; dedTypeAria: string; dedNameAria: string;
  pieceViewer: string; secure: string;
}

export interface Config {
  schema: 1;
  lang: string;
  org: { name: string; shortName: string; siteUrl: string };
  brand: {
    logoColor: string | null; logoWhite: string | null; mark: string | null;
    colors: Colors;
    derive: { emphasis: boolean; link: boolean; tint: boolean };
    /* body is the face of every word. head, when set, is the face of the big headlines only, at headWeight.
       files are the client's own font files for the body face, when it isn't a Google Fonts family. */
    fonts: { body: string; head: string; headWeight: number; mailerTitle: string; handwriting: string; files: FontFile[] };
  };
  campaign: {
    name: string; headline: RichText; body: string; appealCode: string; appealTooltip: string;
    match: { enabled: boolean; text: string; raised: number; goal: number };
  };
  /* arrow: the arrow box on the Give button's right; without it the label sits in the middle.
     corners: the corners of every button on the page, the Give button's among them (see CORNERS). */
  cta: { title: string; subtitle: string; arrow: boolean; corners: Corners };
  storySets: StorySet[];
  donate: {
    badges: string | null; badgesAlt: string;
    widgetTitle: string;
    frequencies: { once: boolean; monthly: boolean; onceLabel: string; monthlyLabel: string };
    amounts: number[];
    preselect: number | null;
    currency: { symbol: string; code: string; locale: string };
    minimum: number;
    dedication: { enabled: boolean; types: string[] };
    express: { googlePay: boolean; paypal: boolean };
    checkoutMethods: { applePay: boolean; card: boolean; applePayLabel: string; cardLabel: string };
    cardMarks: string | null; cardMarksAlt: string;
    storiesLabel: string;
    links: Link[];
    help: Link[];
  };
  checkout: { title: string; lineItem: string; fine: string };
  thanks: { title: RichText; body: string; signoff: string[]; receiptNote: string; again: string };
  payment: { mode: "mock" | "redirect"; url: string; newTab: boolean };
  strings: Strings;
  mailer: {
    enabled: boolean;
    title: string;
    desk: { width: number; height: number; pieceScale: number };
    scanNote: string; scanNoteColor: string;
    openLabel: string;
    splash: boolean;
    pieces: Piece[];
  };
  qr: { ink: string; level: "L" | "M" | "Q" | "H"; file: string | null; version: number | null; url: string | null };
  build: {
    baseUrl: string; assetVersion: string; reviewToggle: boolean; persistWatched: boolean; analytics: boolean;
    selfHostFonts: boolean;
  };
}

/* One uploaded font file: where it is in the project, and the weight it covers ("400", or "100 900" for a variable font) */
export interface FontFile { path: string; weight: string }

export interface AssetInfo {
  path: string; kind: "image" | "video" | "pdf" | "svg" | "other";
  w?: number; h?: number; duration?: number; bytes: number; original?: string; addedAt: string;
}

export interface QaRun {
  at: string;
  of?: string; // fingerprint of the campaign that was measured (shared/fit.ts); missing on runs made before it existed
  results: { w: number; h: number; layout: string; issues: FitIssue[] }[];
}
export interface FitIssue { code: string; level: "error" | "warn"; msg: string }

export interface ExportInfo { at: string; dir: string; zip: string; url: string; version: string; files: number; bytes: number }

/* Values autofill wrote and no one has checked yet: config path -> where the value came from */
export type FilledMarks = Record<string, "website" | "mailer" | "transcript" | "file name" | "logo file">;

export interface Project {
  slug: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  config: Config;
  assets: Record<string, AssetInfo>;
  qa: QaRun | null;
  filled?: FilledMarks;
  lastExport: ExportInfo | null;
}

/* ---------- Defaults ---------- */

export const uid = (p = "") => p + Math.random().toString(36).slice(2, 8);

export const DEFAULT_STRINGS: Strings = {
  tapHint: "Tap for next · Middle for sound · Hold to pause",
  soundOn: "Turn on sound", mute: "Mute", pause: "Pause", play: "Play",
  prev: "Previous", next: "Next", backToMailer: "Back to the printed mailer", newTag: "NEW",
  amountError: "Choose or enter an amount of {min} or more.",
  otherAmount: "Other amount", theirName: "Their name", dedicate: "Dedicate this donation",
  donate: "Donate", donateAmount: "Donate {amount}", monthly: "monthly", perMonth: "/mo", perMonthLong: " / month",
  appealLabel: "Appeal code", appealWhat: "What is the appeal code?",
  receiptGift: "GIFT", receiptMethod: "METHOD", receiptAppeal: "APPEAL", closeCheckout: "Close checkout",
  placeholder: "Placeholder", visual: "Visual", audio: "Audio", scriptAsCaptions: "(script shown as captions)",
  watchStory: "Watch {story}", openFull: "Open full size", close: "Close",
  prevPiece: "Previous piece", nextPiece: "Next piece", storyOption: "Story option", option: "Option",
  give: "Give", howOften: "How often", giftAmount: "Gift amount", expressAria: "Donate with {method}",
  stepThrough: "Step through the stories", printedMailer: "Printed mailer",
  qrAlt: "QR code: scan with your phone to open the stories",
  qrHit: "QR code on the {piece}. Opens the stories",
  amountAria: "Gift amount in {code}", dedTypeAria: "Dedication type", dedNameAria: "Name of the person you're honoring",
  pieceViewer: "Mailer piece, full size", secure: "Secure donation",
};

export function blankStory(n = 1): Story {
  return {
    id: uid("s-"), ring: "", label: "",
    lead: "[White lead-in]", name: "[colored words]", meta: "[Name · role]",
    video: null, poster: null, dur: 15000, startAt: 0, cta: "",
    captions: [[5200, "[First line of the voiceover script]"], [10000, "[Next line]"]],
    placeholder: { visual: "[What the footage shows]", audio: "[Who speaks]" },
    source: null, processing: null,
  };
}

export function blankConfig(orgName = "Your Organization"): Config {
  return {
    schema: 1,
    lang: "en",
    org: { name: orgName, shortName: orgName.split(" ")[0] || orgName, siteUrl: "https://example.org/" },
    brand: {
      logoColor: null, logoWhite: null, mark: null,
      colors: {
        primary: "#1F5FD6", emphasis: "#1F5FD6", link: "#17489F", tint: "#F1F5FD",
        ink: "#1F2328", body: "#404040", gray: "#63666A", line: "#D8D8D8", desk: "#E3E5E8",
      },
      derive: { emphasis: true, link: true, tint: true },
      fonts: { body: "Inter", head: "", headWeight: 300, mailerTitle: "Inter", handwriting: "Caveat", files: [] },
    },
    campaign: {
      name: "[Campaign name]",
      headline: "Help us raise <em>[goal]</em> by [date].",
      body: "[Two or three sentences from the approved mailer, word for word.]",
      appealCode: "",
      appealTooltip: "This code links your gift to the letter you received, so it’s credited to the right organization and appeal.",
      match: { enabled: false, text: "[Match line from the mailer]", raised: 0, goal: 0 },
    },
    cta: { title: "Yes! I want to help", subtitle: "[Sub-line from the reply form]", arrow: true, corners: "sharp" },
    storySets: [{ id: "1", title: "Option 1", stories: [blankStory(1), blankStory(2), blankStory(3)] }],
    donate: {
      badges: null, badgesAlt: "",
      widgetTitle: "Secure donation",
      frequencies: { once: true, monthly: true, onceLabel: "Give once", monthlyLabel: "Monthly" },
      amounts: [1000, 500, 250, 100, 50, 25],
      preselect: null,
      currency: { symbol: "$", code: "USD", locale: "en-US" },
      minimum: 1,
      dedication: { enabled: true, types: ["In honor of", "In memory of"] },
      express: { googlePay: true, paypal: true },
      checkoutMethods: { applePay: true, card: true, applePayLabel: "Apple Pay", cardLabel: "Card" },
      cardMarks: null, cardMarksAlt: "Accepted cards",
      storiesLabel: "Their stories",
      links: [
        { label: "Contact Us", url: "https://example.org/" },
        { label: "Other Ways to Give", url: "https://example.org/" },
        { label: "Terms and Policies", url: "https://example.org/" },
      ],
      help: [
        { label: "Is my donation secure?", url: "https://example.org/" },
        { label: "Is this donation tax-deductible?", url: "https://example.org/" },
        { label: "Can I cancel my recurring donation?", url: "https://example.org/" },
        { label: "Report a problem", url: "https://example.org/" },
      ],
    },
    checkout: { title: "Complete your gift", lineItem: "{campaign} gift", fine: "Prototype checkout. No payment is taken." },
    thanks: {
      title: "Thank <em>you</em>.",
      body: "Your {amount} {campaign} gift [what it makes possible, in the client's words].",
      signoff: ["With thanks,", "[Signer's name]", "[Signer's title], {org}"],
      receiptNote: "A receipt is on its way to your inbox.",
      again: "Watch the stories again",
    },
    payment: { mode: "mock", url: "https://example.org/donate?amount={amount}&frequency={frequency}&appeal={appeal}", newTab: false },
    strings: { ...DEFAULT_STRINGS },
    mailer: {
      enabled: true,
      title: `${orgName} [campaign]`,
      desk: { width: 27.8, height: 16.8, pieceScale: 0.92 },
      scanNote: "Scan me with your phone!", scanNoteColor: "#1F2328",
      openLabel: "Open the stories",
      splash: true,
      pieces: [],
    },
    qr: { ink: "#231F20", level: "L", file: null, version: null, url: null },
    build: {
      baseUrl: "https://example.github.io/instagive/",
      assetVersion: today(), reviewToggle: false, persistWatched: true, analytics: true, selfHostFonts: false,
    },
  };
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

/* Fill any fields an older project.json lacks, so the builder and runtime can rely on the full shape. */
export function normalizeConfig(c: Partial<Config> & Record<string, any>): Config {
  const base = blankConfig(c.org?.name);
  const merge = (a: any, b: any): any => {
    if (Array.isArray(a)) return Array.isArray(b) ? b : a;
    if (a && typeof a === "object") {
      const out: any = { ...a };
      if (b && typeof b === "object") for (const k of Object.keys(b)) out[k] = k in a ? merge(a[k], b[k]) : b[k];
      return out;
    }
    return b === undefined ? a : b;
  };
  const cfg: Config = merge(base, c);
  cfg.storySets = (cfg.storySets?.length ? cfg.storySets : base.storySets).map((set) => ({
    ...set,
    stories: set.stories.map((s) => {
      const out: Story = Object.assign({ ...blankStory(), placeholder: null, captions: [] }, s);
      /* "Story 3" was the label every story used to start with; an empty one now follows the title */
      if (UNTOUCHED_LABEL.test(out.ring)) out.ring = "";
      if (UNTOUCHED_LABEL.test(out.label)) out.label = "";
      return out;
    }),
  }));
  const pieceDefaults = { imgSource: null, pxW: 0, pxH: 0, alt: "", rotMobile: 0, zoomWidth: 1100, qr: null, group: 0, order: 0, z: 1 };
  cfg.mailer.pieces = cfg.mailer.pieces.map((p) => Object.assign({ ...pieceDefaults }, p));
  return cfg;
}

/* ---------- Story labels ---------- */

const UNTOUCHED_LABEL = /^Story \d+$/;
const isReal = (t: string) => !!t && !/\[[^\]]*\]/.test(t); // not empty, not a [placeholder]
const bare = (t: string) => t.replace(/[\s.,;:!?…–—-]+$/, "");
/* Whole words that fit in `max` characters */
function wordsWithin(t: string, max: number): string {
  const out: string[] = [];
  for (const w of t.split(" ")) { if ([...out, w].join(" ").length > max) break; out.push(w); }
  return bare(out.join(" ")) || t.slice(0, max);
}

/* A story's title is one line, with the words to show in the client's color between asterisks. It's stored either
   as a white lead-in plus colored words (how transcripts fill it) or as one string with <em>; both draw the same.
   Editing it writes the second form. */
export function titleStars(s: Pick<Story, "lead" | "name">): string {
  const lead = isReal((s.lead || "").trim()) ? s.lead : "";
  const name = isReal(stripTags(s.name || "").trim()) ? s.name : "";
  if (!lead.trim()) return name.replace(/<em>(.*?)<\/em>/gi, "*$1*").replace(/<[^>]+>/g, "");
  const n = stripTags(name).trim();
  return n ? `${lead.trim()} *${n}*` : lead;
}
/* A story's two short labels follow its title unless someone writes their own. The header line is the whole
   title, cut at a word with an ellipsis past 28 characters. The circle label is the colored words when they
   fit in 12 characters. With no title yet, or colored words too long for the circle, it's "Story 3". */
export function storyLabels(s: Pick<Story, "ring" | "label" | "lead" | "name">, i: number): { ring: string; label: string; cut: boolean } {
  const clean = (t: string) => stripTags(t || "").replace(/\s+/g, " ").trim();
  const name = clean(s.name), lead = clean(s.lead), fallback = `Story ${i + 1}`;
  const title = isReal(name) ? bare([isReal(lead) ? lead : "", name].filter(Boolean).join(" ")) : "";
  let ring = (s.ring || "").trim(), label = (s.label || "").trim(), cut = false;
  if (!ring) {
    /* the colored words: the whole second half after a lead-in, else the emphasized words, else a short title itself */
    const ems = [...(s.name || "").matchAll(/<em>(.*?)<\/em>/gi)].map((m) => clean(m[1])).join(" ");
    const n = isReal(name) ? bare(isReal(lead) ? name : ems || name) : "";
    ring = n && n.length <= 12 ? n[0].toUpperCase() + n.slice(1) : fallback;
  }
  if (!label) {
    if (!title) label = fallback;
    else if (title.length <= 28) label = title;
    else { label = wordsWithin(title, 27) + "…"; cut = true; }
  }
  return { ring, label, cut };
}

/* ---------- Journey steps (where the preview jumps) and the rail's five stages ---------- */

export type StepId =
  | "brand" | "campaign" | "mailer" | "qr" | "cta" | "donate" | "checkout" | "thanks" | "publish"
  | `story:${string}`;

/* The rail shows five stages. Each is one page in the editor, made of the steps listed here, top to bottom;
   Stories is one page per story (story:<set>:<index>). */
export type StageId = "details" | "mailer" | "stories" | "giving" | "export";
export const STAGES: { id: StageId; title: string; steps: StepId[] }[] = [
  { id: "details", title: "Details", steps: ["brand", "campaign"] },
  { id: "mailer", title: "Mailer", steps: ["mailer"] },
  { id: "stories", title: "Stories", steps: [] },
  { id: "giving", title: "Giving", steps: ["cta", "donate", "checkout", "thanks"] },
  { id: "export", title: "Export", steps: ["publish", "qr"] },
];
export const stageOf = (step: StepId): StageId =>
  step.startsWith("story:") ? "stories" : STAGES.find((s) => s.steps.includes(step))?.id ?? "details";

/* A story is held on one frame while it's edited. The frame is 1.2 s in, unless the captions start before
   then: the title card leaves 0.2 s after the first caption, so the hold stops just short of that and the
   title being typed stays on screen. */
export const HOLD_T = 1200;
export function holdT(s: Pick<Story, "captions"> | null | undefined): number {
  const first = s?.captions?.[0]?.[0];
  return typeof first === "number" ? Math.max(0, Math.min(HOLD_T, first + 150)) : HOLD_T;
}

export interface PreviewAt {
  view: "mailer" | "stories";
  set: number;
  step: number | "donate" | "checkout" | "thanks";
  t?: number;        // ms into a story (frozen previews)
  freeze?: boolean;  // hold the story clock
  dedicate?: boolean;
}
