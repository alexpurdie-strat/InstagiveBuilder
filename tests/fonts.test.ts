/* The repository is public, so it must not hold a font file: RKD's faces are licensed and linked from RKD's own
   webfont files, and a client's font files belong in that campaign, which stays out of git. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("the repository holds no font files", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
  const fonts = tracked.filter((f) => /\.(woff2?|ttf|otf|eot|dfont|pfb|pfm|afm)$/i.test(f));
  assert.deepEqual(fonts, [], "font files tracked in git");
});
