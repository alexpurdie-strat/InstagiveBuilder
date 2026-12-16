/* The stories of a set, across the top of the Stories page: pick one, drag to reorder, add one. They look like
   the story circles on the gift page, so the row reads as the thing it edits. */
import { useState } from "react";
import { blankStory, storyLabels } from "../../shared/schema.ts";
import { storyStep } from "../../shared/validate.ts";
import { fileUrl } from "../api.ts";
import { Icon } from "../fields.tsx";
import { Badge, parseStoryStep } from "../JourneyRail.tsx";
import { useEd } from "../store.ts";

export function StoryTabs() {
  const { project, slug, update, step, select, issues } = useEd();
  const c = project.config;
  const cur = parseStoryStep(step);
  const si = Math.min(cur?.set ?? 0, c.storySets.length - 1);
  const set = c.storySets[si];
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  if (!set) return null;

  const add = () => {
    if (set.stories.length >= 6) return;
    update((d) => { d.config.storySets[si].stories.push(blankStory(set.stories.length + 1)); });
    select(storyStep(si, set.stories.length));
  };
  const move = (from: number, to: number) => {
    if (from === to) return;
    update((d) => { const a = d.config.storySets[si].stories; const [x] = a.splice(from, 1); a.splice(to, 0, x); });
    if (cur && cur.idx === from) select(storyStep(si, to));
  };

  return (
    <div className="stabs">
      {c.storySets.length > 1 && (
        <div className="setbar" role="group" aria-label="Story sets">
          {c.storySets.map((s, i) => <button key={s.id} aria-pressed={i === si} onClick={() => select(storyStep(i, 0))}>{s.title}</button>)}
        </div>
      )}
      <div className="stabs-row" role="tablist" aria-label="Stories">
        {set.stories.map((s, i) => {
          const id = storyStep(si, i);
          const mine = issues.filter((x) => x.step === id);
          const on = step === id;
          return (
            <button key={s.id} role="tab" aria-selected={on} className={`stab${over === i && drag !== null && drag !== i ? " drag-over" : ""}`}
              title={`Story ${i + 1}. Drag to reorder.`} onClick={() => select(id)}
              draggable onDragStart={() => setDrag(i)} onDragEnd={() => { setDrag(null); setOver(null); }}
              onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDrop={() => { if (drag != null) move(drag, i); setDrag(null); setOver(null); }}>
              <span className={`ring${s.poster ? "" : " ph"}`} style={s.poster ? { backgroundImage: `url("${fileUrl(slug, s.poster)}")` } : undefined}>{s.poster ? null : i + 1}</span>
              <span className="nm">{storyLabels(s, i).ring}</span>
              {mine.some((x) => x.level !== "info") && <Badge list={mine} />}
            </button>
          );
        })}
        {set.stories.length < 6 && <button className="stab add" onClick={add} aria-label="Add a story" title="Add a story"><span className="ring">{Icon.plus}</span><span className="nm">Add</span></button>}
      </div>
    </div>
  );
}
