/* The journey, in the order a donor meets it: print → QR → stories → give → thanks. */
import { useState, type ReactNode } from "react";
import { blankStory, uid, type StepId } from "../shared/schema.ts";
import { stripTags } from "../shared/rich.ts";
import { storyStep, type Issue } from "../shared/validate.ts";
import { fileUrl } from "./api.ts";
import { Icon } from "./fields.tsx";
import { useEd } from "./store.ts";

export const parseStoryStep = (s: StepId) => {
  const m = /^story:(\d+):(\d+)$/.exec(s);
  return m ? { set: Number(m[1]), idx: Number(m[2]) } : null;
};

function Badge({ list }: { list: Issue[] }) {
  const e = list.filter((i) => i.level === "error").length, w = list.filter((i) => i.level === "warn").length;
  if (e) return <span className="badge err" title={`${e} to fix`}>{e}</span>;
  if (w) return <span className="badge warn" title={`${w} to check`}>{w}</span>;
  return <span className="badge ok">{Icon.check}</span>;
}

function Item({ id, icon, title, sub, node }: { id: StepId; icon?: ReactNode; title: ReactNode; sub?: ReactNode; node?: ReactNode }) {
  const { step, select, issues } = useEd();
  return (
    <li>
      <button className="jitem" aria-current={step === id} onClick={() => select(id)}>
        {node ?? <span className="node">{icon}</span>}
        <span className="t"><b>{title}</b>{sub && <small>{sub}</small>}</span>
        <Badge list={issues.filter((i) => i.step === id)} />
      </button>
    </li>
  );
}

export function JourneyRail() {
  const { project, slug, update, step, select, issues } = useEd();
  const c = project.config;
  const cur = parseStoryStep(step);
  const [setIdx, setSetIdx] = useState(cur?.set ?? 0);
  const si = Math.min(cur?.set ?? setIdx, c.storySets.length - 1);
  const set = c.storySets[si];
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const addStory = () => {
    if (!set || set.stories.length >= 6) return;
    update((d) => { d.config.storySets[si].stories.push(blankStory(set.stories.length + 1)); });
    select(storyStep(si, set.stories.length));
  };
  const addSet = () => {
    const n = c.storySets.length;
    update((d) => { d.config.storySets.push({ id: uid(), title: `Option ${n + 1}`, stories: [blankStory(1), blankStory(2), blankStory(3)] }); });
    setSetIdx(n); select(storyStep(n, 0));
  };
  const move = (from: number, to: number) => {
    if (from === to) return;
    update((d) => {
      const a = d.config.storySets[si].stories;
      const [x] = a.splice(from, 1); a.splice(to, 0, x);
    });
    if (cur && cur.set === si && cur.idx === from) select(storyStep(si, to));
  };

  return (
    <nav className="rail" aria-label="Journey">
      <div className="stage-h">Setup<span className="spacer" /></div>
      <ul className="jlist">
        <Item id="brand" icon={Icon.brand} title="Client brand" sub={c.org.name} />
        <Item id="campaign" icon={Icon.flag} title="Campaign" sub={c.campaign.name} />
      </ul>

      <div className="stage-h">Print<span className="spacer" /></div>
      <ul className="jlist">
        <Item id="mailer" icon={Icon.mail} title="Printed mailer" sub={c.mailer.enabled ? `${c.mailer.pieces.length} pieces on the desk` : "Off: the QR opens the stories"} />
        <Item id="qr" icon={Icon.qr} title="QR code" sub={c.qr.file ? `Version ${c.qr.version} · level ${c.qr.level}` : "Not generated"} />
      </ul>

      <div className="stage-h">Stories<span className="spacer" /></div>
      {c.storySets.length > 1 || cur ? (
        <div className="setbar" role="group" aria-label="Story sets">
          {c.storySets.map((s, i) => <button key={s.id} aria-pressed={i === si} onClick={() => { setSetIdx(i); select(storyStep(i, 0)); }}>{s.title}</button>)}
          <button onClick={addSet} title="Add a story set (a second option for review)">+</button>
        </div>
      ) : null}
      <ul className="jlist">
        {set?.stories.map((s, i) => {
          const id = storyStep(si, i);
          const thumb = s.poster ? { backgroundImage: `url("${fileUrl(slug, s.poster)}")` } : undefined;
          return (
            <li key={s.id} draggable onDragStart={() => setDrag(i)} onDragEnd={() => { setDrag(null); setOver(null); }}
              onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDrop={() => { if (drag != null) move(drag, i); setDrag(null); setOver(null); }}>
              <button className={`jitem${over === i && drag !== i ? " drag-over" : ""}`} aria-current={step === id} onClick={() => select(id)}>
                <span className={`node thumb${s.poster ? "" : " ph"}`} style={thumb}>{s.poster ? null : <span style={{ fontSize: 10, fontWeight: 700, color: "var(--ink)" }}>{i + 1}</span>}</span>
                <span className="t"><b>{s.ring || `Story ${i + 1}`}</b><small>{s.video ? `${(s.dur / 1000).toFixed(0)} s · ${stripTags(s.name)}` : "Placeholder"}</small></span>
                <Badge list={issues.filter((x) => x.step === id)} />
              </button>
            </li>
          );
        })}
        <Item id="cta" icon={Icon.button} title="Give button" sub={c.cta.title} />
      </ul>
      <div className="addrow">
        <button className="btn sm" onClick={addStory} disabled={!set || set.stories.length >= 6}>{Icon.plus}Add story</button>
        {c.storySets.length === 1 && !cur && <button className="btn sm ghost" onClick={addSet}>Add set</button>}
      </div>

      <div className="stage-h">Give<span className="spacer" /></div>
      <ul className="jlist">
        <Item id="donate" icon={Icon.heart} title="Gift page" sub={`${c.donate.amounts.length} amounts · appeal ${c.campaign.appealCode || "none"}`} />
        <Item id="checkout" icon={Icon.card} title="Checkout" sub={c.payment.mode === "redirect" ? "Hands off to the payment page" : "Mock checkout"} />
        <Item id="thanks" icon={Icon.star} title="Thank-you" sub="Receipt with the appeal code" />
      </ul>

      <div className="stage-h">Ship<span className="spacer" /></div>
      <ul className="jlist">
        <Item id="publish" icon={Icon.ship} title="Check and export" sub={project.lastExport ? `Last export ${new Date(project.lastExport.at).toLocaleString()}` : "Static site + zip"} />
      </ul>
    </nav>
  );
}
