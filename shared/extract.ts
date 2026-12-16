/* Autofill helpers that find copy instead of writing it: the mailer's printed text and the story transcripts.
   Everything here returns candidates. Staff choose what to use, and the builder marks what was filled so it gets checked. */
import type { Caption } from "./schema.ts";

const ENT: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘",
  rdquo: "”", ldquo: "“", hellip: "…", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•",
};
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  });

/* ---------- printed text ---------- */

/* Join a printed block's wrapped lines into running text, mending words hyphenated at the line end */
export function unwrap(block: string): string {
  return block.split("\n").map((s) => s.trim()).filter(Boolean).reduce((acc, line) => {
    if (!acc) return line;
    if (/[a-z]-$/.test(acc) && /^[a-z]/.test(line)) return acc.slice(0, -1) + line;
    return acc + " " + line;
  }, "");
}
export const paragraphs = (text: string) => text.split(/\n{2,}/).map(unwrap).filter(Boolean);

/* Alt text for a piece: its printed copy, read in order. Long letters stop at a sentence near 1,200 characters. */
export function altFromText(text: string): string {
  let s = paragraphs(text).join(" ").replace(/\s+/g, " ").trim();
  if (s.length > 1200) {
    const cut = s.slice(0, 1200);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    s = (end > 600 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "")) + " …";
  }
  return s;
}

const MONEY = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/g;
const money = (s: string) => [...s.matchAll(MONEY)].map((m) => Number(m[1].replace(/,/g, "")) + (m[2] ? Number(m[2]) / 100 : 0));
const sentences = (s: string) => s.split(/(?<=[.!?…])\s+(?=[“"‘'(]?[A-Z0-9$])/).map((x) => x.trim()).filter(Boolean);
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sept?\\.?|Oct\\.?|Nov\\.?|Dec\\.?";
const DATE = new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?\\b`, "g");
const CLOSING = /^(sincerely|with (?:heartfelt )?(?:gratitude|thanks|appreciation|hope|love)|gratefully|warmly|warm regards|in (?:gratitude|partnership|hope)|yours (?:truly|sincerely)|with deep gratitude|thank you|best regards|respectfully|with thanks and hope)[,.!]?$/i;

/* Guess what a printed page is, for naming the piece the way a print team would */
export function guessPieceName(text: string, w: number, h: number, n: number): string {
  const t = text.trim();
  if (/^\s*(?:☐|□|❑)?\s*yes\b[,!.]/im.test(t) || money(t).length >= 4) return "Reply form";
  if (/^dear\b/im.test(t) || /\b(sincerely|gratefully|with gratitude)\b/i.test(t)) return h >= 9 || t.length > 600 ? "Letter" : "Note";
  if (w >= 8.5 && w > h * 1.6 && t.length < 400) return "Envelope";
  if (w <= 7 && h <= 7) return "Card";
  return `Page ${n}`;
}

export interface MailerFindings {
  headlines: string[];
  bodies: string[];
  amounts: number[];
  goal: number | null;
  deadline: string | null;
  match: string | null;
  matchGoal: number | null;
  appealCodes: string[];
  replyLine: string | null;
  signer: { name: string; title: string } | null;
  url: string | null;
}

/* printed postal markings, never campaign copy */
const POSTAL = /\b(business reply|no postage|postage (?:paid|will be paid)|nonprofit org|first[- ]class mail|presorted|permit no)\b/i;

export function scanMailer(pages: { text: string; heads?: string[] }[]): MailerFindings {
  const all = pages.map((p) => p.text).join("\n\n");
  const lines = all.split("\n").map((l) => l.trim());
  const flat = paragraphs(all).join(" \n");
  const sents = paragraphs(all).flatMap(sentences);

  /* The ask string: the longest run of dollar amounts on short lines (a reply form), not amounts inside sentences */
  let best: number[] = [];
  let run: number[] = [];
  const flush = () => { if (new Set(run).size > new Set(best).size) best = run; run = []; };
  for (const l of lines) {
    if (!l) continue; // amounts printed in separate boxes come out as separate blocks
    const a = money(l);
    const words = l.replace(MONEY, "").split(/\s+/).filter((x) => /[a-z]{2}/i.test(x)).length;
    if (a.length && words <= 4) run.push(...a); else flush();
  }
  flush();
  const amounts = [...new Set(best)].filter((n) => n >= 1).sort((a, b) => b - a).slice(0, 6);

  const goalS = sents.find((s) => /\b(raise|goal|reach|meet)\b/i.test(s) && money(s).length);
  const goal = goalS ? Math.max(...money(goalS)) : null;

  let deadline: string | null = null;
  for (const m of flat.matchAll(DATE)) {
    const before = flat.slice(Math.max(0, m.index! - 32), m.index!);
    if (/\b(by|before|until|through|deadline|midnight|ends?)\b/i.test(before)) { deadline = m[0]; break; }
    deadline ??= m[0];
  }

  const match = sents.find((s) => s.length <= 180 && /\b(match(?:ed|ing)?|doubled?|tripled?|[23]\s?[x×])\b/i.test(s)) ?? null;

  /* Appeal and source codes: short letter-and-digit tokens, preferring ones printed next to "code" */
  const codes = new Map<string, number>();
  for (const l of lines) {
    for (const m of l.matchAll(/\b(?=[A-Z0-9-]{5,14}\b)(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9]+(?:-[A-Z0-9]+)?\b/g)) {
      const t = m[0];
      if (/^\d{5}-\d{4}$/.test(t) || /^(COVID-19|501C3|W-9|PO\d+)$/i.test(t) || /^[23]X$/.test(t)) continue;
      codes.set(t, (codes.get(t) || 0) + 1 + (/\b(appeal|source|code|ref|mail(ing)?\s?id)\b/i.test(l) ? 5 : 0));
    }
  }
  const appealCodes = [...codes.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 3);

  const yes = paragraphs(all).find((p) => /^\s*(?:☐|□|❑)?\s*yes\b[,!.]/i.test(p));
  const replyLine = yes ? (/^\s*(?:☐|□|❑)?\s*(yes\b[,!.]?\s*[^.!?]*[.!?]?)/i.exec(yes)?.[1] || "").trim().slice(0, 90) || null : null;

  let signer: MailerFindings["signer"] = null;
  for (let i = 0; i < lines.length && !signer; i++) {
    if (!CLOSING.test(lines[i])) continue;
    const next = lines.slice(i + 1).filter(Boolean).slice(0, 5).filter((l) => !/^p\.?\s?s\.?/i.test(l));
    const name = next.find((l) => /^[A-Z][\w.'’-]*(?:\s+[A-Z][\w.'’-]*){1,4}(?:,\s*.+)?$/.test(l) && l.length <= 70 && !/\d/.test(l));
    if (!name) continue;
    const [n, inlineTitle] = name.split(/,\s*/, 2);
    const title = inlineTitle || next[next.indexOf(name) + 1] || "";
    signer = { name: n.trim(), title: title.length <= 90 ? title.trim() : "" };
  }

  const urls = [...all.matchAll(/(?<![@\w.])(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:org|com|net|us|edu|ca)(?:\/[^\s)"”,]*)?/gi)].map((m) => m[0].replace(/[.;:]$/, ""));
  const url = urls.sort((a, b) => Number(b.includes("/")) - Number(a.includes("/")))[0] ?? null;

  const headlines = [...new Set(pages.flatMap((p) => p.heads || []).map((h) => h.replace(/\s+/g, " ").trim()))]
    .filter((h) => h.length >= 12 && h.length <= 90 && !/^\$?\d/.test(h) && !POSTAL.test(h)).slice(0, 5);
  const bodies = paragraphs(all).filter((p) => p.length >= 100 && p.length <= 460 && money(p).length <= 2 && !/^dear\b/i.test(p)).slice(0, 4);

  const matchGoal = match && money(match).length ? Math.max(...money(match)) : null;
  return { headlines, bodies, amounts, goal, deadline, match, matchGoal, appealCodes, replyLine, signer, url };
}

/* ---------- transcripts ---------- */

export interface TranscriptResult {
  captions: Caption[];
  text: string;            // the transcript as running text, speaker labels and times removed
  timed: boolean;          // times came from the file (SRT, VTT or [mm:ss] stamps)
  speaker: string | null;  // the most frequent speaker label, if the transcript had any
  durMs: number;
}

const TIME = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;
const toMs = (m: RegExpExecArray | RegExpMatchArray) =>
  ((Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number((m[4] || "0").padEnd(3, "0"));
const LABEL = /^\s*(?:>>\s*)?([A-Z][\w.'’-]*(?:\s[A-Z][\w.'’-]*){0,3}|SPEAKER\s?\d+|Speaker\s?\d+)\s*:\s+/;

/* Caption lines: a sentence each, long sentences split at a comma or a joining word near the middle */
export function captionLines(text: string, max = 84): string[] {
  const out: string[] = [];
  const split = (s: string) => {
    if (s.length <= max) { out.push(s); return; }
    const mid = s.length / 2;
    let at = -1;
    for (const m of s.matchAll(/[,;:—–]\s+|\s+(?=(?:and|but|because|so|when|until|which|who)\s)/g)) {
      const i = m.index! + m[0].length;
      if (i > 18 && s.length - i > 12 && (at < 0 || Math.abs(i - mid) < Math.abs(at - mid))) at = i;
    }
    if (at < 0) { at = s.lastIndexOf(" ", Math.min(max, Math.round(mid + 10))); if (at < 12) at = max; }
    split(s.slice(0, at).trim()); split(s.slice(at).trim());
  };
  sentences(text.replace(/\s+/g, " ").trim()).forEach(split);
  return out.filter(Boolean);
}

/* SRT, WebVTT, "[00:12] Name: words" or plain text. Plain text is timed by word count across the story,
   starting after the title card (the runtime hides the title when the first caption appears). */
export function parseTranscript(raw: string, opts: { durMs?: number; titleMs?: number } = {}): TranscriptResult {
  const src = raw.replace(/\r\n?/g, "\n").replace(/^﻿/, "").trim();
  const labels = new Map<string, number>();
  const clean = (s: string) => {
    s = s.replace(/<v\s+([^>]+)>/gi, (_, n: string) => { labels.set(n.trim(), (labels.get(n.trim()) || 0) + 1); return ""; })
      .replace(/<[^>]+>|\{\\[^}]*\}/g, "").replace(/\[(?:music|applause|laughter|inaudible)[^\]]*\]/gi, "");
    const m = LABEL.exec(s);
    if (m && !/^(note|webvtt)$/i.test(m[1])) { labels.set(m[1], (labels.get(m[1]) || 0) + 1); s = s.slice(m[0].length); }
    return decodeEntities(s).replace(/\s+/g, " ").trim();
  };
  const speaker = () => {
    const top = [...labels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return top && !/^speaker\s?\d+$/i.test(top) ? top : null;
  };

  if (/-->/.test(src)) {
    const caps: Caption[] = [];
    let end = 0;
    for (const block of src.split(/\n{2,}/)) {
      const ls = block.split("\n");
      const ti = ls.findIndex((l) => l.includes("-->"));
      if (ti < 0) continue;
      const [a, b] = ls[ti].split("-->");
      const s = TIME.exec(a), e = TIME.exec(b);
      if (!s) continue;
      const text = clean(ls.slice(ti + 1).join(" "));
      if (!text) continue;
      const t0 = toMs(s), t1 = e ? toMs(e) : t0 + 3000;
      /* long cues (speech recognizers write whole sentences) become caption-sized lines, timed by word share */
      const parts = text.length > 84 ? captionLines(text) : [text];
      const words = parts.map((x) => x.split(/\s+/).length), total = words.reduce((a2, b2) => a2 + b2, 0);
      let w = 0;
      parts.forEach((x, k) => { caps.push([Math.round(t0 + ((t1 - t0) * w) / total), x]); w += words[k]; });
      end = Math.max(end, t1);
    }
    caps.sort((x, y) => x[0] - y[0]);
    return { captions: caps, text: caps.map((c) => c[1]).join(" "), timed: true, speaker: speaker(), durMs: end || (caps.at(-1)?.[0] ?? 0) + 3000 };
  }

  /* "[00:12] words" or "00:12 Name: words" stamps at line starts */
  const stamped = src.split("\n").map((l) => {
    const m = /^\s*[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?\s*[-–]?\s*/.exec(l);
    return m ? { ms: toMs(TIME.exec(m[1])!), text: clean(l.slice(m[0].length)) } : { ms: -1, text: clean(l) };
  }).filter((x) => x.text);
  if (stamped.length > 1 && stamped.filter((x) => x.ms >= 0).length >= stamped.length * 0.6) {
    const caps: Caption[] = [];
    let last = 0;
    for (const x of stamped) {
      if (x.ms >= 0) last = x.ms;
      const parts = captionLines(x.text);
      parts.forEach((p, i) => caps.push([last + i * 2600, p]));
    }
    return { captions: caps, text: stamped.map((x) => x.text).join(" "), timed: true, speaker: speaker(), durMs: (caps.at(-1)?.[0] ?? 0) + 3000 };
  }

  const text = src.split("\n").map(clean).filter(Boolean).join(" ");
  const parts = captionLines(text);
  const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
  const total = parts.reduce((n, p) => n + words(p), 0) || 1;
  const start = opts.titleMs ?? 5200;
  const natural = start + (total / 2.6) * 1000 + 1200;
  const durMs = Math.max(opts.durMs || 0, Math.round(natural / 100) * 100);
  const span = durMs - start - 800;
  let w = 0;
  const captions: Caption[] = parts.map((p) => { const t = Math.round((start + (w / total) * span) / 100) * 100; w += words(p); return [t, p]; });
  return { captions, text, timed: false, speaker: speaker(), durMs };
}

/* Title ideas: short spoken lines, split into a white lead-in and the colored words */
const BREAK = new Set(["until", "because", "when", "so", "and", "but", "for", "to", "with", "without", "who", "that", "if", "every", "no", "never", "from", "is", "was", "can"]);
export function splitTitle(s: string): { lead: string; name: string } {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length <= 4) return { lead: "", name: s };
  const lo = Math.floor(words.length * 0.3), hi = Math.ceil(words.length * 0.65);
  let at = -1;
  for (let i = lo; i <= hi; i++) if (BREAK.has(words[i]?.toLowerCase().replace(/[^a-z]/g, ""))) { at = i; break; }
  if (at < 0) at = Math.ceil(words.length * 0.45);
  /* don't leave the lead-in hanging on an article, preposition or possessive */
  const WEAK = /^(a|an|the|of|to|in|on|at|my|our|your|their|his|her|its|with|for|and|about|from|by)$/i;
  while (at > 2 && WEAK.test(words[at - 1].replace(/[^a-z]/gi, ""))) at--;
  return { lead: words.slice(0, at).join(" "), name: words.slice(at).join(" ") };
}

export function titleIdeas(text: string, n = 5): { lead: string; name: string; text: string }[] {
  const pool = new Map<string, number>();
  sentences(text.replace(/\s+/g, " ")).forEach((s, i) => {
    const whole = s.length <= 58;
    const pieces = whole ? [s] : s.split(/[,;—–]\s+/);
    for (let p of pieces) {
      p = p.replace(/^(and|but|so|because)\s+/i, "").replace(/^[“"]|[”"]$/g, "").trim();
      p = p.charAt(0).toUpperCase() + p.slice(1);
      const wc = p.split(/\s+/).length;
      if (p.length < 24 || p.length > 58 || wc < 5) continue;
      if (/^(um|uh|so|yeah|okay|well)\b/i.test(p)) continue;
      if ((p.match(/["“”]/g) || []).length % 2) continue; // a quote cut in half
      let score = 6 - Math.abs(p.length - 44) / 10 - i * 0.03;
      if (/\b(I|we|my|our|me|us|you|your)\b/i.test(p)) score += 2.5;
      if (/\b(never|always|every|until|because|hope|home|life|alive|family|together|again|purpose|cure|fight|survive|strong|love|matter|change|future|first|last|all)\b/i.test(p)) score += 2;
      if (/[.!]$/.test(p)) score += 0.5;
      if (!whole) score -= 2;
      if (/^(initially|unfortunately|then|also|which|where|when|while|actually|basically|lo and behold)\b/i.test(p)) score -= 1.5;
      pool.set(p, Math.max(pool.get(p) ?? -99, score));
    }
  });
  return [...pool.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => ({ ...splitTitle(t), text: t }));
}

/* "megan-story_v2 FINAL.mp4" -> "Megan story" */
export function prettyName(file: string): string {
  const base = file.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/\s*\(\d+\)/g, "").replace(/[-_.]+/g, " ")
    .replace(/\b(v\d+|final|draft|edit|export|vertical|horizontal|9x16|1080p|720p|4k|\d{3,4}x\d{3,4}|copy)\b/gi, "")
    .replace(/\s+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Story";
}
/* ---------- a new campaign, from its files ---------- */

/* The client's name from the printed copy. Strongest: who the check is payable to and the 501(c)(3) line.
   Then a copyright line, then names repeated across the pieces that end like an organization's. A name that
   matches the printed web address gets a nudge; the address alone is the last resort. */
const ORG_WORD = /^(fund|foundation|society|association|alliance|center|centre|network|coalition|trust|mission|ministries|hospital|shelter|bank|council|institute|project|partners|charities|charity|league|services|rescue|clinic|church|school|university|college|museum|library|club|hospice|collective|initiative|inc\.?|international|cross|army|kitchen|pantry|relief|program|programs|house|home)$/i;
const NAME = String.raw`((?:The )?[A-Z0-9][\w.&'’-]*(?: (?:of|for|and|&|the|[A-Z0-9][\w.&'’-]*)){0,6})`;
const trimName = (s: string) => s.replace(/(?: (?:of|for|and|&|the))+$/i, "").replace(/[.,;:]+$/, "").trim();
const caseKey = (s: string) => s.toLowerCase().replace(/[’']/g, "'");
const isCaps = (s: string) => s === s.toUpperCase();

export function guessOrg(texts: string[], url?: string | null): string | null {
  const flat = texts.join("\n").replace(/\s+/g, " ");
  const host = (() => { try { return new URL(/^https?:/.test(url || "") ? url! : `https://${url}`).hostname.replace(/^www\./, ""); } catch { return ""; } })();
  const label = url ? host.split(".")[0] : "";
  const tally = new Map<string, { name: string; score: number }>();
  const add = (raw: string | undefined, w: number) => {
    if (!raw) return;
    const name = trimName(raw);
    const words = name.split(" ");
    if (name.length < 3 || name.length > 60 || words.length > 7 || /^(the|dear|yes|p\.s\.)$/i.test(name)) return;
    const k = caseKey(name), cur = tally.get(k);
    /* keep the version that isn't set in capitals, as a logo lockup often is */
    const pretty = cur && !isCaps(cur.name) ? cur.name : name;
    tally.set(k, { name: pretty, score: (cur?.score || 0) + w });
  };
  for (const m of flat.matchAll(new RegExp(String.raw`payable to ${NAME}`, "g"))) add(m[1], 6);
  for (const m of flat.matchAll(new RegExp(String.raw`${NAME},? is an? (?:registered |qualified |tax-exempt |nonprofit )*(?:organization under section )?501\(c\)\(3\)`, "g"))) add(m[1], 6);
  for (const m of flat.matchAll(new RegExp(String.raw`(?:©|\(c\)|Copyright)\s*(?:\d{4}\s+)?${NAME}`, "gi"))) add(m[1], 4);
  for (const line of texts.join("\n").split("\n"))
    for (const m of line.matchAll(new RegExp(NAME, "g"))) {
      const n = trimName(m[1]);
      if (n.split(" ").length >= 2 && ORG_WORD.test(n.split(" ").pop()!)) add(n, 1);
    }
  if (label) for (const v of tally.values()) if (caseKey(v.name).replace(/[^a-z0-9]/g, "").includes(label.replace(/-/g, ""))) v.score += 2;
  const best = [...tally.values()].sort((a, b) => b.score - a.score || b.name.length - a.name.length)[0];
  if (best && best.score >= 2) return isCaps(best.name) ? titleCase(best.name.toLowerCase()) : best.name;
  return label && label.length > 2 ? titleCase(label.replace(/-/g, " ")) : null;
}

const SMALL = /^(a|an|and|as|at|by|for|in|of|on|or|the|to)$/i;
export const titleCase = (s: string) => s.split(" ").map((w, i) => (i && SMALL.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");

/* A campaign name from the print file's name: "hollowbrook-year-end-2026.pdf" -> "Year End 2026".
   Drops the client's name, appeal codes and print-production words. Empty when nothing useful is left. */
export function campaignFromFile(file: string, org?: string | null): string {
  const drop = new Set((org || "").toLowerCase().split(/\s+/).filter((w) => w.length > 2));
  /* "(1)" is a download duplicate's suffix, not part of the name */
  const words = file.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/\s*\(\d+\)/g, "").replace(/[-_.]+/g, " ").split(/\s+/).filter((w) => w
    && !drop.has(w.toLowerCase())
    && !/^\d{2}[a-z]{1,4}\d{2,4}$/i.test(w)
    && !/^(v\d+|final|draft|proof|print|press|hi ?res|lo ?res|lowres|hires|mailer|package|pdf|copy|for|web|r\d+)$/i.test(w));
  const name = titleCase(words.join(" "));
  return /[a-z]{3}/i.test(name) ? name : "";
}

export const ringLabel = (name: string) => {
  if (name.length <= 12) return name;
  const out: string[] = [];
  for (const w of name.split(" ")) { if ((out.join(" ") + " " + w).trim().length > 12) break; out.push(w); }
  return out.join(" ") || name.slice(0, 12);
};
