/* The rail: five stages, in the order a campaign is put together. Each is one page in the editor. */
import { useRef, type ReactNode } from "react";
import { STAGES, stageOf, type StageId, type StepId } from "../shared/schema.ts";
import { storyStep, type Issue } from "../shared/validate.ts";
import { Icon } from "./fields.tsx";
import { useEd } from "./store.ts";

export const parseStoryStep = (s: StepId) => {
  const m = /^story:(\d+):(\d+)$/.exec(s);
  return m ? { set: Number(m[1]), idx: Number(m[2]) } : null;
};

/* What's needed in a set of issues: errors first, then to-dos. Optional notes don't count. */
export function Badge({ list }: { list: Issue[] }) {
  const e = list.filter((i) => i.level === "error").length, w = list.filter((i) => i.level === "warn").length;
  if (e) return <span className="badge err" title={`${e} to fix`}>{e}</span>;
  if (w) return <span className="badge warn" title={`${w} to do`}>{w}</span>;
  return <span className="badge ok">{Icon.check}</span>;
}

function Stage({ id, icon, sub, to }: { id: StageId; icon: ReactNode; sub: ReactNode; to: StepId }) {
  const { step, select, issues } = useEd();
  const on = stageOf(step) === id;
  return (
    <li>
      <button className="jitem" aria-current={on} onClick={() => select(to)}>
        <span className="node">{icon}</span>
        <span className="t"><b>{STAGES.find((s) => s.id === id)!.title}</b><small>{sub}</small></span>
        <Badge list={issues.filter((i) => stageOf(i.step) === id)} />
      </button>
    </li>
  );
}

export function JourneyRail() {
  const { project, step } = useEd();
  const c = project.config;
  /* Stories opens on the story last worked on, if it's still there */
  const last = useRef({ set: 0, idx: 0 });
  const cur = parseStoryStep(step);
  if (cur) last.current = cur;
  const set = Math.min(last.current.set, c.storySets.length - 1);
  const idx = Math.min(last.current.idx, Math.max(0, (c.storySets[set]?.stories.length ?? 1) - 1));

  const stories = c.storySets[set]?.stories ?? [];
  const filmed = stories.filter((s) => s.video).length;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

  return (
    <nav className="rail" aria-label="Campaign steps">
      <ol className="jlist">
        <Stage id="details" icon={Icon.brand} to="brand" sub={c.org.name} />
        <Stage id="mailer" icon={Icon.mail} to="mailer" sub={c.mailer.enabled ? `${n(c.mailer.pieces.length, "piece", "pieces")} on the desk` : "Off: the QR code opens the stories"} />
        <Stage id="stories" icon={Icon.film} to={storyStep(set, idx)}
          sub={`${n(stories.length, "story", "stories")}${filmed < stories.length ? `, ${filmed} with video` : ""}${c.storySets.length > 1 ? ` · ${c.storySets.length} sets` : ""}`} />
        <Stage id="giving" icon={Icon.heart} to="cta" sub={c.payment.mode === "redirect" ? "Client’s payment page" : "Mock checkout"} />
        <Stage id="export" icon={Icon.ship} to="publish" sub={project.lastExport ? `Last export ${new Date(project.lastExport.at).toLocaleDateString()}` : "Checklist, QR code and zip"} />
      </ol>
    </nav>
  );
}
