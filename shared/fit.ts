/* The fit check (blueprint §14.5 and §15): the sizes every campaign is measured at, how the builder knows a
   saved run still matches the campaign, and one finding per problem however many sizes it shows at. */
import type { Config, QaRun } from "./schema.ts";

/* Blueprint §15: the sizes every build is checked at */
export const QA_SIZES: [number, number][] = [
  [375, 812], [700, 900], [760, 600], [820, 1180], [934, 941], [1024, 768], [1040, 860],
  [1067, 941], [1079, 900], [1280, 800], [1366, 768], [1440, 900], [1920, 1080],
];

/* A short fingerprint of the campaign a run measured (FNV-1a). A saved run with another one is out of date. */
export function fitKey(config: Config): string {
  const s = JSON.stringify(config);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}
export const fitCurrent = (qa: QaRun | null | undefined, config: Config) =>
  !!qa && qa.results.length === QA_SIZES.length && qa.of === fitKey(config);

export interface FitFinding {
  code: string; level: "error" | "warn";
  story: number | null;      // which story it is about (0-based), when it is about one
  msg: string;               // as measured at the first size it shows at
  sizes: [number, number][]; // every size it shows at, in the order checked
}

/* The same problem at eight sizes is one thing to fix. Problems are the same when they have the same code and
   are about the same story; the pixel counts in their messages differ from size to size. */
export function fitFindings(qa: QaRun | null | undefined): FitFinding[] {
  const out = new Map<string, FitFinding>();
  for (const r of qa?.results || []) for (const iss of r.issues) {
    /* The Give button over the title card is one of two fixes: a story's own sub-line, which is about that
       story, or the shared one, which is one thing to fix however many stories show it */
    const shared = iss.code === "cta-overlap" && !/this story's/.test(iss.msg);
    const m = /^Story (\d+): (.)/.exec(iss.msg);
    const story = m && !shared ? Number(m[1]) - 1 : null;
    const msg = m && shared ? m[2].toUpperCase() + iss.msg.slice(m[0].length) : iss.msg;
    const key = `${iss.code}|${story ?? ""}`;
    const f = out.get(key);
    if (!f) out.set(key, { code: iss.code, level: iss.level, story, msg, sizes: [[r.w, r.h]] });
    else {
      if (iss.level === "error") f.level = "error";
      if (!f.sizes.some(([w, h]) => w === r.w && h === r.h)) f.sizes.push([r.w, r.h]);
    }
  }
  return [...out.values()];
}

/* "Shows at 375×812 and 4 more sizes." */
export function fitWhere(sizes: [number, number][]): string {
  if (!sizes.length) return "";
  const [w, h] = sizes[0], more = sizes.length - 1;
  return `Shows at ${w}×${h}${more ? ` and ${more} more ${more === 1 ? "size" : "sizes"}` : ""}.`;
}
