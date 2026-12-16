/* Transcripts: the caption lines and their times, from the formats people are handed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { captionLines, parseTranscript, splitTitle } from "../shared/extract.ts";
import { HOLD_T, holdT } from "../shared/schema.ts";

test("SRT: times, speaker labels and markup", () => {
  const r = parseTranscript(`1
00:00:01,200 --> 00:00:03,900
Dana: I nearly <i>hung up</i> three times.

2
00:00:04,000 --> 00:00:06,500
Dana: Then somebody answered.
`);
  assert.equal(r.timed, true);
  assert.deepEqual(r.captions, [[1200, "I nearly hung up three times."], [4000, "Then somebody answered."]]);
  assert.equal(r.speaker, "Dana");
  assert.equal(r.durMs, 6500);
  assert.equal(r.text, "I nearly hung up three times. Then somebody answered.");
});

test("WebVTT: voice tags, entities, sound cues and a byte order mark", () => {
  const r = parseTranscript(`﻿WEBVTT\r\n\r\nNOTE made by a recognizer\r\n\r\n00:01.000 --> 00:03.500\r\n<v Ruth>Dan &amp; I gave what we could.\r\n\r\n00:03.500 --> 00:05.000\r\n[music]\r\n\r\n00:05.000 --> 00:07.250\r\n<v Ruth>It came back twice over.\r\n`);
  assert.deepEqual(r.captions, [[1000, "Dan & I gave what we could."], [5000, "It came back twice over."]]);
  assert.equal(r.speaker, "Ruth");
  assert.equal(r.durMs, 7250);
});

test("a long cue is split into caption-sized lines inside its own time", () => {
  const long = "When the furnace went out in February we had no idea who to call, and the first person who picked up the phone stayed on the line until a repair was booked.";
  const r = parseTranscript(`00:00:02.000 --> 00:00:12.000\n${long}\n`);
  assert.ok(r.captions.length >= 2);
  assert.equal(r.captions[0][0], 2000);
  for (const [t, line] of r.captions) { assert.ok(t >= 2000 && t < 12000, `time ${t}`); assert.ok(line.length <= 84, `${line.length} characters`); }
  assert.equal(r.captions.map((c) => c[1]).join(" "), long);
});

test("stamped lines: [mm:ss] at the start of each line", () => {
  const r = parseTranscript(`[00:05] Marcus: The heat was off for nine days.\n[00:12] Marcus: One call fixed it.\n[01:02] Thank you.`);
  assert.equal(r.timed, true);
  assert.deepEqual(r.captions, [[5000, "The heat was off for nine days."], [12000, "One call fixed it."], [62000, "Thank you."]]);
  assert.equal(r.speaker, "Marcus");
});

test("plain text is timed by word count, starting after the title card", () => {
  const r = parseTranscript("The heat was off for nine days. One call fixed it. I still have the number on the fridge.", { titleMs: 4200, durMs: 20000 });
  assert.equal(r.timed, false);
  assert.equal(r.captions.length, 3);
  assert.equal(r.captions[0][0], 4200);
  assert.ok(r.captions.every((c, i, a) => !i || c[0] > a[i - 1][0]), "times rise");
  assert.ok(r.captions[2][0] < 20000);
  assert.equal(r.durMs, 20000);
});

test("caption lines break at a comma or a joining word, never mid-word", () => {
  const s = "We keep the line open every night of the year because nobody plans the night the heat goes out or the cupboard is empty.";
  const lines = captionLines(s);
  assert.ok(lines.length >= 2 && lines.every((l) => l.length <= 84));
  assert.equal(lines.join(" "), s);
});

test("a title is split into a lead-in and the colored words", () => {
  assert.deepEqual(splitTitle("One call fixed it"), { lead: "", name: "One call fixed it" });
  const { lead, name } = splitTitle("One phone call turned a very hard winter around");
  assert.equal(`${lead} ${name}`, "One phone call turned a very hard winter around");
  assert.ok(lead && name && !/\b(a|the|of|to)$/i.test(lead), `lead: ${lead}`);
});

test("a held story stops on the title, even when the captions start early", () => {
  assert.equal(holdT(null), HOLD_T);
  assert.equal(holdT({ captions: [] }), 1200);
  assert.equal(holdT({ captions: [[5200, "Later."]] }), 1200);
  assert.equal(holdT({ captions: [[300, "I nearly hung up."]] }), 450, "the title leaves 200 ms after the first caption");
  assert.equal(holdT({ captions: [[0, "Right away."]] }), 150);
});
