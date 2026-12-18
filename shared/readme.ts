/* The README that ships inside an export: what was built, the QR code, the stories, the checks and how to host
   it. The same text from the server and from the browser version. */
import { fitCurrent } from "./fit.ts";
import type { Project } from "./schema.ts";
import { stripTags } from "./rich.ts";
import { countBy, plainMsg, stepName, titleText, validate, type Issue } from "./validate.ts";

export function readme(project: Project, extra: { missing: string[]; fontNote: string }): string {
  const c = project.config;
  const L: string[] = [];
  const title = [c.org.name, c.campaign.name].filter((s) => s && s.trim()).join(": ");
  L.push(`# ${title || project.name}`, "");
  L.push(`Instagive build \`${c.build.assetVersion}\`, exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from the “${project.name}” project.`, "");

  L.push("## Published URL", "", c.build.baseUrl || "(not set)", "");

  L.push("## QR code", "");
  if (c.qr.file) {
    const stem = c.qr.file.replace(/\.svg$/, "").replace(/-rounded$/, "");
    L.push(`- \`${stem}.svg\`: vector, square modules, for print`);
    L.push(`- \`${stem}.png\`: 1200 px PNG`);
    L.push(`- \`${stem}-rounded.svg\`: rounded modules, for the web`);
    L.push("");
    const size = c.qr.version ? 17 + 4 * c.qr.version : null;
    L.push(`Encodes ${c.qr.url || "(unknown URL)"}${c.qr.version ? `, version ${c.qr.version} (${size}×${size} modules)` : ""}, error correction ${c.qr.level}, ink ${c.qr.ink}.`);
    if (c.qr.url && c.qr.url !== c.build.baseUrl) L.push("", `**Warning:** the QR code encodes ${c.qr.url}, but the published URL is ${c.build.baseUrl}. Regenerate it.`);
  } else {
    L.push("No QR code was generated.");
  }
  L.push("");

  L.push("## Stories", "");
  c.storySets.forEach((set, si) => {
    const ships = si === 0 || c.build.reviewToggle;
    L.push(`### ${set.title || `Set ${si + 1}`}${ships ? "" : " (not shipped: the review toggle is off)"}`, "");
    set.stories.forEach((s, i) => {
      const t = titleText(s) || stripTags(s.ring) || `Story ${i + 1}`;
      const media = s.video ? `\`${s.video}\` (${(s.dur / 1000).toFixed(1)} s)` : "placeholder";
      L.push(`${i + 1}. ${t}: ${media}`);
    });
    if (!set.stories.length) L.push("(no stories)");
    L.push("");
  });

  const issues = validate(project);
  const n = countBy(issues);
  L.push("## Validation", "");
  L.push(`${n.error} error${n.error === 1 ? "" : "s"}, ${n.warn} warning${n.warn === 1 ? "" : "s"}, ${n.info} note${n.info === 1 ? "" : "s"}.`, "");
  /* Each line names its step: several messages only make sense with it ("Replace the placeholder copy in the body") */
  const line = (kind: string, i: Issue) => `- ${kind}, ${stepName(i.step)}: ${plainMsg(i)}`;
  for (const i of issues.filter((x) => x.level === "error")) L.push(line("Error", i));
  for (const i of issues.filter((x) => x.level === "warn")) L.push(line("Warning", i));
  for (const i of issues.filter((x) => x.level === "info")) L.push(line("Note", i));
  if (extra.missing.length) for (const m of extra.missing) L.push(`- Missing file: \`${m}\` is referenced by the config but isn't in the project.`);
  if (issues.length || extra.missing.length) L.push("");

  L.push("## QA matrix", "");
  if (!project.qa || !project.qa.results.length) {
    L.push("Not run.");
  } else {
    /* The builder measures after every change; an export made before it caught up says so */
    L.push(`Run ${project.qa.at}.${fitCurrent(project.qa, project.config) ? "" : " The campaign has changed since this run."}`, "", "| Viewport | Layout | Issues |", "|---|---|---|");
    for (const r of project.qa.results) {
      const iss = r.issues.length ? r.issues.map((x) => `${x.level === "error" ? "Error" : "Warning"}: ${x.msg}`).join("<br>") : "None";
      L.push(`| ${r.w}×${r.h} | ${r.layout} | ${iss.replace(/\|/g, "\\|")} |`);
    }
  }
  L.push("");

  L.push("## Fonts", "", extra.fontNote === "Google Fonts link" ? "Loaded from Google Fonts." : `Fonts are ${extra.fontNote}.`, "");
  /* the client's own font files go out with the page, where any visitor's browser downloads them */
  const own = project.config.brand.fonts.files?.length || 0;
  if (own) L.push(`The page also serves the client's own font ${own === 1 ? "file" : "files"} (${own} in assets/fonts/). Anyone who opens the page can download ${own === 1 ? "it" : "them"}, so host it only on an address the client's web font license covers.`, "");

  L.push("## Host it", "");
  L.push("Upload the contents of this folder to any static host that answers HTTP range requests: GitHub Pages,");
  L.push("S3 (with or without CloudFront), Netlify, Cloudflare Pages or another CDN. Range requests let phones seek");
  L.push("and stream the story videos. Don't test with `python -m http.server`: it ignores range requests, so video");
  L.push("seeking fails. `.nojekyll` keeps GitHub Pages from skipping files.");
  L.push("");
  L.push(`Bump \`build.assetVersion\` (now \`${c.build.assetVersion}\`) whenever art or video changes, so browsers fetch the new files.`);
  L.push("");
  return L.join("\n");
}
