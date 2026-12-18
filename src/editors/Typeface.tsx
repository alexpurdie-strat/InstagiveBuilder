/* The typeface: four kinds of type as sample tiles, and an Add for any other face, by its Google Fonts name or as
   the client's own font files. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { resolveColors } from "../../shared/color.ts";
import { FONT_EXT, fontSet, readFont, weightLabel, type FontMeta } from "../../shared/fontfile.ts";
import {
  BODY_FONTS, TITLE_FONTS, TYPE_KINDS, cssName, faceHref, fontsHref, headFace, headWeight, kindFonts, ownFacesCss, ownFonts,
  samplesHref, typeKind, type TypeKind,
} from "../../shared/fonts.ts";
import { stripTags } from "../../shared/rich.ts";
import { cornersOf, type Config } from "../../shared/schema.ts";
import { api, fileUrl } from "../api.ts";
import { Field, Icon } from "../fields.tsx";
import { useEd } from "../store.ts";
import { Head } from "./index.tsx";

const SANS = "system-ui,sans-serif", SERIF = 'Georgia,"Times New Roman",serif', HAND = '"Bradley Hand","Segoe Print",cursive';
const fallback = (name: string) => (/caveat|script|hand|kalam/i.test(name) ? HAND : /serif|slab/i.test(name) && !/sans/i.test(name) ? SERIF : SANS);
const stack = (name: string) => `"${cssName(name)}",${fallback(name)}`;
/* a tile shows its kind's headline face; the light headline weight is too thin to read at tile size */
const tileFace = (k: TypeKind) => ({ name: k.head || k.body, weight: k.weight === 300 ? 400 : k.weight });

/* The tiles' fonts carry only the two letters a tile shows, so they go by names of their own: under its real
   name, a cut-down face would be picked up by anything else on the page set in that face. */
const SAMPLE = "IG Sample ";
let asked = false;
function loadSamples() {
  if (asked) return;
  asked = true;
  fetch(samplesHref(TYPE_KINDS.map(tileFace))).then((r) => (r.ok ? r.text() : "")).then((css) => {
    const faces = css.match(/@font-face\s*\{[^}]*\}/g);
    if (!faces) return;
    const el = document.createElement("style");
    el.dataset.igSamples = "";
    el.textContent = faces.join("\n").replace(/font-family:\s*'([^']+)'/g, (_m, n: string) => `font-family: '${SAMPLE}${n}'`);
    document.head.appendChild(el);
  }).catch(() => { asked = false; }); // offline: the tiles show a stand-in face, and ask again next time
}

/* The campaign's faces in full, for the builder's own samples of the client's page (here and on the Give button):
   the same Google Fonts request the page makes, and the client's own font files */
export function useClientFonts(slug: string | undefined, config: Config | undefined) {
  const href = config ? fontsHref(config) : "";
  const own = config && slug ? ownFacesCss(config.brand.fonts, (p) => fileUrl(slug, p)) : "";
  useEffect(() => {
    let el = document.getElementById("ig-client-face") as HTMLLinkElement | null;
    if (!href) { el?.remove(); return; }
    if (!el) { el = document.createElement("link"); el.id = "ig-client-face"; el.rel = "stylesheet"; document.head.appendChild(el); }
    if (el.getAttribute("href") !== href) el.setAttribute("href", href);
  }, [href]);
  useEffect(() => {
    let el = document.getElementById("ig-client-own");
    if (!own) { el?.remove(); return; }
    if (!el) { el = document.createElement("style"); el.id = "ig-client-own"; document.head.appendChild(el); }
    if (el.textContent !== own) el.textContent = own;
  }, [own]);
}

/* A typed name as Google Fonts spells it, or why not. Google is exact about capitals, so a few spellings are tried.
   It answers an unknown family with an error the browser hides, which looks the same as having no connection: a
   family that's certainly there tells the two apart. */
const KNOWN = [...new Set([...BODY_FONTS, ...TITLE_FONTS, "Source Serif 4", "Caveat", "Lora", "EB Garamond", "Archivo", "Jost", "Fraunces", "Newsreader", "PT Serif", "Bitter", "Crimson Pro"])].sort();
async function findFamily(typed: string): Promise<{ name: string } | { error: string }> {
  const name = typed.trim().replace(/\s+/g, " ");
  const known = KNOWN.find((k) => k.toLowerCase() === name.toLowerCase());
  const titled = name.toLowerCase().replace(/(^|[\s-])[a-z]/g, (c) => c.toUpperCase());
  for (const n of [...new Set([known, name, titled].filter(Boolean) as string[])]) {
    try {
      const r = await fetch(faceHref(n));
      if (r.ok) return { name: /font-family:\s*'([^']+)'/.exec(await r.text())?.[1] || n };
    } catch { /* an unknown name, or no connection */ }
  }
  let online = false;
  try { online = (await fetch(faceHref("Inter"))).ok; } catch { /* offline */ }
  return { error: online ? `Google Fonts has no family called “${name}”. Check the spelling against fonts.google.com.` : "Couldn’t reach Google Fonts to check that name." };
}

type NewFonts = ReturnType<typeof ownFonts>;

function AddFace({ onAdd }: { onAdd: (f: NewFonts) => void }) {
  const { slug } = useEd();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null), picker = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => { input.current?.focus(); }, []);

  async function byName(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy("Checking the name…"); setErr("");
    const got = await findFamily(name);
    setBusy("");
    if ("error" in got) setErr(got.error); else onAdd(ownFonts(got.name));
  }

  async function byFiles(list: File[]) {
    const fonts = list.filter((x) => FONT_EXT.test(x.name));
    if (!fonts.length) { if (list.length) setErr("A font file ends in .woff2, .woff, .ttf or .otf."); return; }
    setBusy(fonts.length === 1 ? "Adding the file…" : `Adding ${fonts.length} files…`); setErr("");
    try {
      const found: (FontMeta & { path: string })[] = [];
      for (const x of fonts) {
        const meta = readFont(x.name, await x.arrayBuffer());
        const { asset } = await api.upload(slug, x, "fonts");
        found.push({ ...meta, path: asset.path });
      }
      const set = fontSet(found);
      if (set) onAdd(ownFonts(set.family, set.files));
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  return (
    <form className="face-add" onSubmit={byName}>
      <label className="lbl" htmlFor={id}>Add a typeface</label>
      <div className="row">
        <input id={id} ref={input} className="inp" list={`${id}-known`} value={name} placeholder="A Google Fonts name, such as Lora" autoComplete="off" spellCheck={false}
          onChange={(e) => { setName(e.target.value); setErr(""); }} />
        <datalist id={`${id}-known`}>{KNOWN.map((k) => <option key={k} value={k} />)}</datalist>
        <button className="btn sm" disabled={!!busy || !name.trim()}>Add</button>
        <span className="or">or</span>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => picker.current?.click()}>{Icon.upload}Upload font files</button>
        <input ref={picker} type="file" hidden multiple accept=".woff2,.woff,.ttf,.otf" onChange={(e) => { const list = [...(e.target.files || [])]; e.target.value = ""; void byFiles(list); }} />
      </div>
      <div className="hint" aria-live="polite">{busy || "An added face sets every word on the page. Upload the client’s own files only when their license covers the web: one file for each weight, or a single variable font."}</div>
      {err && <div className="issue warn" role="alert">{Icon.warn}<span>{err}</span></div>}
    </form>
  );
}

export function TypefaceEditor() {
  const { project, update } = useEd();
  const c = project.config, f = c.brand.fonts;
  const rc = resolveColors(c);
  const kind = typeKind(f);
  const [adding, setAdding] = useState(false);
  useEffect(loadSamples, []);
  const set = (fonts: NewFonts) => update((d) => { Object.assign(d.config.brand.fonts, fonts); }, "typeface");
  const headline = stripTags(c.campaign.headline).trim();
  const what = kind
    ? kind.head ? `${kind.label}: ${kind.head} headlines, ${kind.body} text` : kind.id === "bold" ? `${kind.label}: ${kind.body}, heavy headlines` : `${kind.label}: ${kind.body}`
    : f.body;

  return <>
    <Head title="Typeface">The look of the headlines and the text. Bold and Script change the headlines only, so forms and buttons stay easy to read.</Head>
    <div className="ed-body"><div className="sec type-body">
      <Field path="brand.fonts.body">
        <div className="faces" role="radiogroup" aria-label="Typeface">
          {TYPE_KINDS.map((k) => {
            const t = tileFace(k), on = kind?.id === k.id;
            return (
              <label key={k.id} className={`face${on ? " on" : ""}`}>
                <input type="radio" name="typeface" value={k.id} checked={on} onChange={() => set(kindFonts(k))} />
                <span className="ag" aria-hidden="true" style={{ fontFamily: `"${SAMPLE}${t.name}",${fallback(t.name)}`, fontWeight: t.weight }}>Ag</span>
                <span className="nm">{k.label}</span>
                {on && <i aria-hidden="true">{Icon.check}</i>}
              </label>
            );
          })}
          {!kind && (
            <label className="face on">
              <input type="radio" name="typeface" value="own" checked onChange={() => {}} />
              <span className="ag" aria-hidden="true" style={{ fontFamily: stack(f.body) }}>Ag</span>
              <span className="nm">{f.body}</span>
              <i aria-hidden="true">{Icon.check}</i>
            </label>
          )}
          <button type="button" className={`face add${adding ? " open" : ""}`} aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <span className="ag" aria-hidden="true">{Icon.plus}</span>
            <span className="nm">Add</span>
          </button>
        </div>
        {adding && <AddFace onAdd={(fonts) => { set(fonts); setAdding(false); }} />}
        {!kind && f.files.length > 0 && <div className="hint">From the uploaded files: {f.files.map((x) => weightLabel(x.weight)).join(", ")}. Where the page asks for a weight that isn’t there, the nearest one stands in.</div>}
      </Field>
      <div className="type-sample" aria-label="The campaign’s words in this typeface" style={{ fontFamily: stack(f.body), background: rc.tint, color: rc.ink }}>
        <small>{what}</small>
        {headline && <b style={{ fontFamily: stack(headFace(f)), fontWeight: headWeight(f) }}>{headline}</b>}
        {c.campaign.body && <p style={{ color: rc.body }}>{c.campaign.body}</p>}
        <div className="give" style={{ background: rc.primary, color: rc.onPrimary, borderRadius: cornersOf(c).r }}>
          <strong>{c.cta.title}</strong>
          {c.cta.subtitle && <span>{c.cta.subtitle}</span>}
        </div>
      </div>
    </div></div>
  </>;
}
