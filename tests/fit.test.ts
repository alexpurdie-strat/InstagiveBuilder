/* The fit check's results: when a saved run still stands, how its findings are grouped, and where each one lands
   on the checklist. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { QA_SIZES, fitCurrent, fitFindings, fitKey, fitWhere } from "../shared/fit.ts";
import { blankConfig, blankStory, type FitIssue, type Project, type QaRun } from "../shared/schema.ts";
import { validate } from "../shared/validate.ts";

const config = () => { const c = blankConfig("Hollowbrook Community Fund"); c.storySets[0].stories = [blankStory(1), blankStory(2), blankStory(3)]; return c; };
const issue = (code: string, level: FitIssue["level"], msg: string): FitIssue => ({ code, level, msg });
/* a run over every size, with problems at the sizes named */
const run = (c: ReturnType<typeof config>, at: Record<string, FitIssue[]> = {}): QaRun => ({
  at: "2026-01-01T00:00:00.000Z", of: fitKey(c),
  results: QA_SIZES.map(([w, h]) => ({ w, h, layout: w < 700 ? "phone" : "wide", issues: at[`${w}x${h}`] || [] })),
});
const project = (c: ReturnType<typeof config>, qa: QaRun | null): Project =>
  ({ slug: "t", name: "T", createdAt: "", updatedAt: "", config: c, assets: {}, qa, lastExport: null });

test("a run stands until the campaign changes", () => {
  const c = config(), qa = run(c);
  assert.match(fitKey(c), /^[0-9a-f]{8}$/);
  assert.equal(fitKey(c), fitKey(structuredClone(c)));
  assert.equal(fitCurrent(qa, c), true);
  const edited = structuredClone(c); edited.cta.title = "Give now";
  assert.notEqual(fitKey(edited), fitKey(c));
  assert.equal(fitCurrent(qa, edited), false);
  assert.equal(fitCurrent(null, c), false);
  assert.equal(fitCurrent({ ...qa, of: undefined }, c), false, "a run saved before fingerprints existed");
  assert.equal(fitCurrent({ ...qa, results: qa.results.slice(0, 5) }, c), false, "a run that didn't cover every size");
});

const CUT = issue("label-cut", "warn", "Story 1: the header label is cut off.");
const OVER = (n: number, own = false) => issue("cta-overlap", "error", `Story ${n}: the Give button overlaps the title card (${own ? "this story's" : "the"} sub-line is too long).`);
const WRAPS = issue("cta-wraps", "error", "The Give label wraps to two lines.");

test("the same problem at several sizes is one finding", () => {
  const c = config();
  const found = fitFindings(run(c, { "375x812": [CUT, OVER(1), OVER(3)], "820x1180": [WRAPS], "934x941": [WRAPS], "1024x768": [CUT], "1280x800": [CUT] }));
  assert.deepEqual(found.map((f) => [f.code, f.story, f.sizes.length]), [["label-cut", 0, 3], ["cta-overlap", null, 1], ["cta-wraps", null, 2]]);
  assert.equal(found[1].msg, "The Give button overlaps the title card (the sub-line is too long).", "the shared sub-line is one fix, named without a story");
  assert.equal(fitWhere(found[0].sizes), "Shows at 375×812 and 2 more sizes.");
  assert.equal(fitWhere(found[2].sizes), "Shows at 820×1180 and 1 more size.");
  assert.equal(fitWhere(found[1].sizes), "Shows at 375×812.");
  assert.deepEqual(fitFindings(null), []);
});

test("a story's own sub-line is that story's finding", () => {
  const found = fitFindings(run(config(), { "375x812": [OVER(1), OVER(2, true)] }));
  assert.deepEqual(found.map((f) => [f.code, f.story]), [["cta-overlap", null], ["cta-overlap", 1]]);
  assert.match(found[1].msg, /^Story 2: /);
});

test("a problem that is a warning at one size and an error at another is an error", () => {
  const found = fitFindings(run(config(), { "375x812": [issue("rings", "warn", "The story rings are crowded.")], "700x900": [issue("rings", "error", "The story rings are crowded.")] }));
  assert.equal(found.length, 1);
  assert.equal(found[0].level, "error");
});

test("each finding lands on the step that fixes it, with a size to show it at", () => {
  const c = config();
  c.storySets[0].stories[1].cta = "A sub-line only this story uses";
  const qa = run(c, {
    "375x812": [CUT, OVER(1), OVER(2, true), issue("title-overlap", "error", "Story 3: the title card runs into the story header.")],
    "820x1180": [WRAPS],
    "1440x900": [issue("panel-overflow", "error", "The gift column is 40px taller than the frame.")],
  });
  const fit = validate(project(c, qa)).filter((i) => i.size);
  const at = (code: RegExp) => { const i = fit.find((x) => code.test(x.msg)); assert.ok(i, String(code)); return [i.step, i.path, i.size]; };
  assert.equal(fit.length, 6);
  assert.deepEqual(at(/header label is cut off/), ["story:0:0", "storySets.0.stories.0.label", [375, 812]]);
  assert.deepEqual(at(/\(the sub-line is too long\)/), ["cta", "cta.subtitle", [375, 812]]);
  assert.deepEqual(at(/this story's sub-line/), ["story:0:1", "storySets.0.stories.1.cta", [375, 812]]);
  assert.deepEqual(at(/runs into the story header/), ["story:0:2", "storySets.0.stories.2.name", [375, 812]]);
  assert.deepEqual(at(/wraps to two lines/), ["cta", "cta.title", [820, 1180]]);
  assert.deepEqual(at(/gift column/), ["donate", "donate.amounts", [1440, 900]]);
  assert.ok(fit.every((i) => /Shows at \d+×\d+/.test(i.msg)));
  assert.equal(validate(project(c, run(c))).filter((i) => i.size).length, 0, "a clean run adds nothing");
});

test("a finding about a story that has since been removed still shows, on the Export step", () => {
  const c = config();
  const qa = run(c, { "375x812": [issue("label-cut", "warn", "Story 7: the header label is cut off.")] });
  const [i] = validate(project(c, qa)).filter((x) => x.size);
  assert.equal(i.step, "publish");
});
