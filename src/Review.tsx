/* Everything the dropped files filled in, as one list on the setup page. Each row is the same field the editor
   shows, so a value that's wrong is changed right here. A value that's right needs nothing: there is no accepting
   or ticking off. A row stays in the list after it's edited, so nothing jumps while someone works down it. */
import { useEffect, useState, type ReactNode } from "react";
import { BODY_FONTS, TITLE_FONTS } from "../shared/fonts.ts";
import { STAGES, stageOf, type Config, type StageId } from "../shared/schema.ts";
import { stepForPath } from "../shared/validate.ts";
import { Amounts, Signoff } from "./editors/index.tsx";
import { AssetField, ColorField, Field, LinkList, More, Num, Rich, Select, StoryTitle, Text } from "./fields.tsx";
import { getIn, useEd } from "./store.ts";

/* How each value Autofill can write is shown: the field its own step uses. Order here is the order in the list. */
type Draw = (path: string, c: Config, m: RegExpExecArray) => ReactNode;
const FIELDS: [RegExp, Draw][] = [
  [/^org\.name$/, (p) => <Text path={p} label="Client name" />],
  [/^org\.shortName$/, (p) => <Text path={p} label="Short name" />],
  [/^org\.siteUrl$/, (p) => <Text path={p} label="Website" mono />],
  [/^brand\.logoColor$/, (p) => <AssetField path={p} label="Color logo" />],
  [/^brand\.mark$/, (p) => <AssetField path={p} label="Compact mark" bg="dark" />],
  [/^brand\.logoWhite$/, (p) => <AssetField path={p} label="White logo" bg="primary" />],
  [/^brand\.colors\.primary$/, (p) => <ColorField path={p} label="Primary color" />],
  [/^brand\.fonts\.body$/, (p) => <Select path={p} label="Typeface" options={BODY_FONTS} />],
  [/^brand\.fonts\.mailerTitle$/, (p) => <Select path={p} label="Mailer title typeface" options={TITLE_FONTS} />],
  [/^campaign\.name$/, (p) => <Text path={p} label="Campaign name" />],
  [/^campaign\.headline$/, (p) => <Rich path={p} label="Headline" warn={70} />],
  [/^campaign\.body$/, (p) => <Text path={p} label="Body" multiline rows={5} warn={300} />],
  [/^campaign\.appealCode$/, (p) => <Text path={p} label="Appeal code" mono />],
  [/^campaign\.match\.text$/, (p) => <Text path={p} label="Match line" />],
  [/^campaign\.match\.goal$/, (p) => <Num path={p} label="Match goal" />],
  [/^mailer\.pieces\.(\d+)\.alt$/, (p, c, m) => <Text path={p} label={c.mailer.pieces[Number(m[1])]?.name || `Piece ${Number(m[1]) + 1}`} multiline rows={3} />],
  /* a title is one row, whichever half of it the files filled */
  [/^(storySets\.\d+\.stories\.(\d+))\.(?:name|lead)$/, (_p, _c, m) => <StoryTitle P={m[1]} label={`Story ${Number(m[2]) + 1}: title`} />],
  [/^storySets\.(\d+)\.stories\.(\d+)\.meta$/, (p, _c, m) => <Text path={p} label={`Story ${Number(m[2]) + 1}: credit line`} />],
  [/^storySets\.(\d+)\.stories\.(\d+)\.ring$/, (p, _c, m) => <Text path={p} label={`Story ${Number(m[2]) + 1}: circle label`} max={12} />],
  [/^storySets\.(\d+)\.stories\.(\d+)\.label$/, (p, _c, m) => <Text path={p} label={`Story ${Number(m[2]) + 1}: header label`} warn={28} />],
  [/^cta\.title$/, (p) => <Text path={p} label="Give button label" max={22} />],
  [/^donate\.amounts$/, () => <Amounts label="Gift amounts" />],
  [/^payment\.url$/, (p) => <Text path={p} label="Payment page" mono />],
  [/^donate\.links$/, (p) => <LinkList path={p} label="Footer links" />],
  [/^donate\.help$/, (p) => <LinkList path={p} label="Help questions" />],
  [/^thanks\.signoff$/, () => <Signoff label="Thank-you sign-off" />],
];
const ALT = /^mailer\.pieces\.\d+\.alt$/;

const rank = (path: string) => { const i = FIELDS.findIndex(([re]) => re.test(path)); return i < 0 ? FIELDS.length : i; };
const stage = (path: string): StageId => stageOf(stepForPath(path));
function inOrder(paths: string[]): string[] {
  const at = (p: string) => STAGES.findIndex((s) => s.id === stage(p));
  return [...paths].sort((a, b) => at(a) - at(b) || rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }));
}
/* The values the files filled in, plus every one that was in the list since it opened (an edit clears its mark) */
function useReviewPaths(): string[] {
  const { project } = useEd();
  const now = Object.keys(project.filled || {});
  const [seen, setSeen] = useState<string[]>(now);
  useEffect(() => {
    const more = now.filter((p) => !seen.includes(p));
    if (more.length) setSeen((s) => [...s, ...more]);
  }, [now.join("|")]);
  const all = [...new Set([...seen, ...now])];
  return inOrder(all).filter((p) => getIn(project.config, p) !== undefined && !(p.endsWith(".lead") && all.includes(p.replace(/\.lead$/, ".name"))));
}

function Row({ path }: { path: string }) {
  const { project } = useEd();
  const c = project.config;
  let field: ReactNode = null;
  for (const [re, draw] of FIELDS) { const m = re.exec(path); if (m) { field = draw(path, c, m); break; } }
  if (!field) {
    const v = getIn(c, path);
    field = <Field label={path} path={path}><div className="rv-raw mono">{typeof v === "string" ? v : JSON.stringify(v)}</div></Field>;
  }
  return <div className="rv-row">{field}</div>;
}

export function ReviewList() {
  const paths = useReviewPaths();
  if (!paths.length) return null;
  return (
    <div className="rv">
      {STAGES.map((s) => {
        const mine = paths.filter((p) => stage(p) === s.id);
        if (!mine.length) return null;
        const alts = mine.filter((p) => ALT.test(p)), rest = mine.filter((p) => !ALT.test(p));
        return (
          <section key={s.id} className="rv-group" aria-label={s.title}>
            <h4>{s.title}</h4>
            {rest.map((p) => <Row key={p} path={p} />)}
            {/* A page of printed copy per piece: long, and rarely wrong, so it opens on request */}
            {alts.length > 0 && (
              <More id="review-alt" label={`Alt text for ${alts.length} mail ${alts.length === 1 ? "piece" : "pieces"}`} note="Each page’s printed copy, as a screen reader says it" paths={alts}>
                {alts.map((p) => <Row key={p} path={p} />)}
              </More>
            )}
          </section>
        );
      })}
    </div>
  );
}
