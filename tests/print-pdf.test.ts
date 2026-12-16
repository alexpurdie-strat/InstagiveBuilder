/* The print PDF reader: what the builder fills in from the client's art. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { guessOrg, scanMailer } from "../shared/extract.ts";
import { blocksFromRuns, pageText, parseBboxLayout, textRun, trimCrop, trimInches, vocabOf, type PageBoxes, type TextRun } from "../shared/pdftext.ts";
import { readSample } from "./sample.ts";

test("the sample mailer: seven pieces, each with its headline", async () => {
  const { pages } = await readSample();
  assert.equal(pages.length, 7);
  assert.deepEqual(pages.map((p) => p.heads[0] ?? null), [
    "Your gift counts twice until December 31.",
    "One phone call can turn a hard winter around.",
    "Simone",
    "YES! Count me in.",
    "Ruth & Dan",
    "One call. Four kinds of help.",
    "BUSINESS REPLY MAIL",
  ]);
});

test("the sample mailer: the copy the setup page fills in", async () => {
  const { pages } = await readSample();
  const found = scanMailer(pages);
  assert.equal(guessOrg(pages.map((p) => p.text)), "Hollowbrook Community Fund");
  assert.deepEqual([...found.amounts].sort((a, b) => a - b), [35, 60, 100, 250, 500]);
  assert.ok(found.appealCodes.includes("26YE042"), `appeal codes: ${found.appealCodes}`);
  assert.equal(found.goal, 100000);
  assert.equal(found.matchGoal, 50000);
  assert.match(String(found.deadline), /December 31/);
  assert.match(String(found.signer?.name ?? found.signer), /Simone Hartley/);
  assert.ok(found.headlines.includes("Your gift counts twice until December 31."));
  assert.match(found.bodies[0] ?? "", /^Last February, Marcus called our help line/);
});

test("letterspaced lines are joined back into words", async () => {
  const { pages } = await readSample();
  assert.match(pages[0].text, /^COMMUNITY FUND$/m);
  assert.match(pages[4].text, /^FROM THE NEIGHBORS CIRCLE$/m);
  assert.match(pages[5].text, /^HOLLOWBROOK COMMUNITY FUND$/m);
  for (const w of ["FOOD", "HOUSING", "HEALTH", "YOUTH"]) assert.match(pages[5].text, new RegExp(`^${w}$`, "m"));
});

const page: PageBoxes = { page: 1, media: { x0: 0, y0: 0, x1: 612, y1: 792 }, trim: { x0: 0, y0: 0, x1: 612, y1: 792 }, rot: 0 };
/* upright type of a size at a place, as pdf.js reports it once it's in page pixels */
const run = (text: string, x: number, y: number, size: number, w = text.length * size * 0.5): TextRun => textRun([size, 0, 0, -size, x, y], text, w)!;

test("the biggest line on a page is its headline", () => {
  const runs = [run("A big headline", 72, 100, 30), ...[0, 1, 2, 3, 4].map((i) => run(`Body copy line number ${i + 1} of the letter.`, 72, 160 + i * 16, 12))];
  const { heads, text } = pageText(blocksFromRuns(runs), page);
  assert.deepEqual(heads, ["A big headline"]);
  assert.match(text, /^A big headline\n\nBody copy line number 1/);
});

test("type set at a slight angle is kept and reads as one line", () => {
  const slope = Math.tan((5 * Math.PI) / 180), size = 20;
  const tilted = (text: string, x: number, y: number) => textRun([size, size * slope, size * slope, -size, x, y], text, text.length * size * 0.5)!;
  assert.equal(textRun([0, 20, -20, 0, 10, 10], "sideways", 80), null, "type turned on its side is left out");
  const a = tilted("The vision is", 100, 300), b = tilted("simple.", 100 + 150, 300 + 150 * slope);
  assert.ok(a.tilt && b.tilt);
  const lines = blocksFromRuns([a, b, ...[0, 1, 2].map((i) => run(`An ordinary line of the letter ${i}`, 72, 500 + i * 16, 12))]).flat();
  assert.ok(lines.some((l) => l.text === "The vision is simple."), JSON.stringify(lines.map((l) => l.text)));
});

test("a letterspaced run with lost word breaks is split on the document's own words", () => {
  const runs = [run("Thank you from the neighbors circle", 72, 100, 12), run("F R O M T H E N E I G H B O R S C I R C L E", 72, 200, 8)];
  const lines = blocksFromRuns(runs, vocabOf([runs])).flat().map((l) => l.text);
  assert.ok(lines.includes("FROM THE NEIGHBORS CIRCLE"), JSON.stringify(lines));
});

test("the crop follows the TrimBox, not the bleed", () => {
  const b: PageBoxes = { page: 1, media: { x0: 0, y0: 0, x1: 702, y1: 315 }, trim: { x0: 9, y0: 9, x1: 693, y1: 306 }, rot: 0 };
  assert.deepEqual(trimInches(b), { w: 9.5, h: 4.125 });
  assert.deepEqual(trimCrop(b, 300), { x: 38, y: 38, w: 2850, h: 1238 });
});

test("pdftotext's layout file is read into blocks and lines", () => {
  const html = `<page width="612" height="792"><flow><block xMin="72" yMin="80" xMax="300" yMax="110">
    <line xMin="72" yMin="80" xMax="300" yMax="110"><word xMin="72" yMin="80" xMax="140" yMax="110">Give</word><word xMin="150" yMin="80" xMax="300" yMax="110">today &amp; twice</word></line>
  </block></flow></page>`;
  const pages = parseBboxLayout(html);
  assert.equal(pages.length, 1);
  assert.equal(pages[0][0][0].text, "Give today & twice");
  assert.equal(pages[0][0][0].y1 - pages[0][0][0].y0, 30);
});
