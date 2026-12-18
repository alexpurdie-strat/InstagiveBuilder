/* The editor column. The rail's five stages are one page each, built from the step editors below; each step
   editor edits a slice of the config, and the preview follows the step being worked on. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ClientSummary } from "../../shared/api.ts";
import { sameName } from "../../shared/client.ts";
import { contrast, resolveColors } from "../../shared/color.ts";
import { CORNERS, STAGES, cornersOf, stageOf, type Corners, type StageId, type StepId } from "../../shared/schema.ts";
import { storyStep } from "../../shared/validate.ts";
import { Icon, AssetField, ColorField, Field, Issues, LinkList, More, Num, Rich, Section, Seg, Text, Toggle, useBind } from "../fields.tsx";
import { parseStoryStep } from "../JourneyRail.tsx";
import { WEB, api } from "../api.ts";
import { Ctx, nav, useEd } from "../store.ts";
import { MailerEditor } from "./Mailer.tsx";
import { ChecksEditor, ExportEditor } from "./Publish.tsx";
import { QrEditor } from "./Qr.tsx";
import { StoryEditor } from "./Story.tsx";
import { StoryTabs } from "./StoryTabs.tsx";
import { TypefaceEditor } from "./Typeface.tsx";

export function Head({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <div className="ed-head"><h2>{title}</h2>{children && <p>{children}</p>}</div>;
}

/* One part of a stage's page. Inside it `step` is the part's own step, so its header counts its own autofilled
   values. Working in a part moves the preview to what that part edits, without scrolling the page. */
function Part({ id, anchor = true, children }: { id: StepId; anchor?: boolean; children: ReactNode }) {
  const ctx = useEd();
  const own = useMemo(() => ({ ...ctx, step: id }), [ctx, id]);
  const here = () => { if (ctx.step !== id) ctx.select(id, true); };
  return (
    <section className="part" data-part={anchor ? id : undefined} onFocusCapture={here} onPointerDownCapture={here}>
      <Ctx.Provider value={own}>{children}</Ctx.Provider>
    </section>
  );
}

/* The editor column: the whole page of the stage the current step belongs to (see STAGES) */
export function Editor() {
  const { step, project, select } = useEd();
  const stage = stageOf(step);
  const s = parseStoryStep(step);
  const box = useRef<HTMLElement>(null);
  const was = useRef<StageId | null>(null);

  /* The story being edited can go away under it (an undo, a delete in another tab): move to the nearest one left */
  const sets = project.config.storySets;
  const gone = !!s && !sets[s.set]?.stories[s.idx];
  useEffect(() => {
    if (!s || !gone || !sets.length) return;
    const set = Math.min(s.set, sets.length - 1);
    select(storyStep(set, Math.max(0, Math.min(s.idx, sets[set].stories.length - 1))), true);
  }, [gone, step]);

  /* Arriving from the rail, the checklist or the address bar: bring that part to the top. A quiet move means
     the person is already working there. Switching between stories keeps the place, to compare the same field. */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const sameStage = was.current === stage;
    was.current = stage;
    if (nav.quiet === step) { nav.quiet = null; return; }
    nav.quiet = null;
    if (stage === "stories") { if (!sameStage) el.scrollTop = 0; return; }
    const part = el.querySelector<HTMLElement>(`[data-part="${step}"]`);
    /* on the Details page a part is a window with space around it: leave some of that above it */
    el.scrollTop = part ? Math.max(0, part.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - (stage === "details" ? 16 : 0)) : 0;
  }, [step, stage]);

  let body: ReactNode;
  if (stage === "stories") body = <><StoryTabs />{s && !gone && <StoryEditor key={step} setIdx={s.set} idx={s.idx} />}</>;
  else if (stage === "mailer") body = <Part id="mailer"><MailerEditor /></Part>;
  else if (stage === "giving") body = <>
    <Part id="cta"><CtaEditor /></Part>
    <Part id="donate"><DonateEditor /></Part>
    <Part id="checkout"><CheckoutEditor /></Part>
    <Part id="thanks"><ThanksEditor /></Part>
  </>;
  else if (stage === "export") body = <>
    <Part id="publish"><ChecksEditor /></Part>
    <Part id="qr"><QrEditor /></Part>
    <Part id="publish" anchor={false}><ExportEditor /></Part>
  </>;
  /* Details has the page to itself: the brand and the campaign side by side, the typeface samples below */
  else body = <div className="details-page">
    <Part id="brand"><BrandEditor /></Part>
    <Part id="campaign"><CampaignEditor /></Part>
    <Part id="brand" anchor={false}><TypefaceEditor /></Part>
  </div>;
  return <aside ref={box} className={`editor stage-${stage}`} aria-label={`${STAGES.find((x) => x.id === stage)!.title} settings`}>{body}</aside>;
}

/* Click a token to insert it at the end of a field */
export function Tokens({ path, tokens }: { path: string; tokens: string[] }) {
  const [v, set] = useBind<string>(path);
  return <div className="chips">{tokens.map((t) => <button key={t} type="button" className="chip tok" onClick={() => set((v || "") + t)}>{t}</button>)}</div>;
}

function Ratio({ a, b, min, label }: { a: string; b: string; min: number; label: string }) {
  const r = contrast(a, b);
  return <span className={`chip ${r >= min ? "ok" : r >= 3 ? "warn" : "err"}`} title={`${label}: needs ${min}:1`}>
    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: b, boxShadow: "0 0 0 1px rgba(0,0,0,.15)" }} />
    <span style={{ color: "inherit" }}>{label} {r.toFixed(2)}:1</span></span>;
}

/* ---------- Brand ---------- */

/* Keep this client for the next campaign: its brand, gift form, checkout, thank-you and payment page */
function SaveClient() {
  const { project, slug, toast } = useEd();
  const name = project.config.org.name.trim();
  const [saved, setSaved] = useState<ClientSummary | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.clients().then((r) => { if (live) setSaved(r.clients.find((c) => sameName(c.name, name)) || null); }).catch(() => {});
    return () => { live = false; };
  }, [name]);
  const save = async () => {
    setBusy(true);
    try {
      await api.save(project); // the saved client is read from the campaign on disk
      const c = await api.saveClient(slug);
      setSaved(c);
      toast(`${c.name} is saved. New campaigns for this client can start from it.`);
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  const when = saved ? new Date(saved.savedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
  return (
    <Section title="Saved client" lede="Keeps the brand, gift form, checkout, thank-you and payment page, so the next campaign for this client starts with them.">
      <div className="row">
        <button className="btn" disabled={busy || !name || /\[/.test(name)} onClick={save}>{busy ? "Saving…" : saved ? "Update the saved client" : "Save this client"}</button>
        {saved && <span className="muted">Saved {when}, from “{saved.from}”.</span>}
      </div>
    </Section>
  );
}

function BrandEditor() {
  const { project, update, autofill } = useEd();
  const c = project.config;
  const rc = resolveColors(c);
  const derive = (k: "emphasis" | "link" | "tint") => (
    <Toggle label="Derive from primary" checked={c.brand.derive[k]} onChange={(v) => update((d) => {
      d.config.brand.derive[k] = v;
      if (!v) d.config.brand.colors[k] = rc[k];
    }, "derive")} />
  );
  return <>
    <Head title="Client brand">The client’s logos and colors. The stories, gift page and mailer all use them.</Head>
    <div className="ed-body">
      <Section title="Organization" right={WEB ? undefined : <button className="btn sm" onClick={() => autofill("website")}>{Icon.wand}Fill from the client’s website</button>}>
        <Text path="org.name" label="Name" warn={24} hint="Shown in the story header next to the mark." />
        <More id="brand-org" note="Short name, website" paths={["org.shortName", "org.siteUrl"]}>
          <div className="grid2">
            <Text path="org.shortName" label="Short name" hint="Page title and receipts." />
            <Text path="org.siteUrl" label="Website" mono />
          </div>
        </More>
      </Section>
      <Section title="Logos" lede="Use the client’s files exactly as supplied: no redrawing or recoloring. Transparent PNG or SVG, trimmed close to the artwork.">
        <AssetField path="brand.logoColor" label="Color logo" hint="Top of the donation page." />
        <More id="brand-logos" note="Compact mark, white logo" paths={["brand.mark", "brand.logoWhite"]}>
          <AssetField path="brand.mark" label="Compact mark" bg="dark" hint="Story header, over video. A square or near-square symbol. Without one, the header shows the name on its own." />
          <AssetField path="brand.logoWhite" label="White logo" bg="primary" hint="Mailer splash, on the primary color. Without one, the splash shows the color logo on white." />
        </More>
      </Section>
      <Section title="Colors" right={<div className="chips"><Ratio a={rc.onPrimary} b={rc.primary} min={4.5} label="Give label" /><Ratio a="#FFFFFF" b={rc.link} min={4.5} label="Links" /></div>}>
        <ColorField path="brand.colors.primary" label="Primary" hint="The Give button, progress, selected amounts and the title bar." />
        <More id="brand-colors" note="Emphasis, links and tint follow the primary. Desk, ink, text, gray, lines."
          paths={["brand.colors.emphasis", "brand.colors.link", "brand.colors.tint", "brand.colors.desk", "brand.colors.ink", "brand.colors.body", "brand.colors.gray", "brand.colors.line"]}>
        <div className="grid2">
          <div className="stack"><ColorField path="brand.colors.emphasis" label="Emphasis" locked={c.brand.derive.emphasis} value={rc.emphasis} />{derive("emphasis")}</div>
          <div className="stack"><ColorField path="brand.colors.link" label="Links" locked={c.brand.derive.link} value={rc.link} />{derive("link")}</div>
        </div>
        <div className="grid2">
          <div className="stack"><ColorField path="brand.colors.tint" label="Tint" locked={c.brand.derive.tint} value={rc.tint} />{derive("tint")}</div>
          <ColorField path="brand.colors.desk" label="Mailer desk" />
        </div>
        <div className="grid2">
          <ColorField path="brand.colors.ink" label="Ink" hint="Headlines." />
          <ColorField path="brand.colors.body" label="Body text" />
        </div>
        <div className="grid2">
          <ColorField path="brand.colors.gray" label="Gray" hint="Secondary text." />
          <ColorField path="brand.colors.line" label="Lines" />
        </div>
        </More>
      </Section>
      <SaveClient />
    </div>
  </>;
}

/* ---------- Campaign ---------- */
function CampaignEditor() {
  const { project } = useEd();
  const m = project.config.campaign.match;
  return <>
    <Head title="Campaign">Copy from the approved mailer, word for word. The page should read like the print the donor is holding.</Head>
    <div className="ed-body">
      <Section title="Copy">
        <Text path="campaign.name" label="Campaign name" hint="Used in the checkout line item and the thank-you." />
        <Rich path="campaign.headline" label="Headline" warn={70} />
        <Text path="campaign.body" label="Body" multiline rows={5} warn={300} hint="Two or three sentences. Every number needs a source in the mailer; don’t add impact claims." />
      </Section>
      <Section title="Appeal code" lede="Ties the gift to this mailing. It shows only in checkout and on the receipt.">
        <div className="grid2">
          <Text path="campaign.appealCode" label="Code" mono />
        </div>
        <More id="campaign-appeal" note="The explanation donors see next to the code" paths={["campaign.appealTooltip"]}>
          <Text path="campaign.appealTooltip" label="Explanation" multiline rows={3} />
        </More>
      </Section>
      <Section title="Match" right={<Toggle path="campaign.match.enabled" label="Show" />}>
        {m.enabled ? <>
          <Text path="campaign.match.text" label="Match line" />
          <div className="grid2">
            <Num path="campaign.match.raised" label="Raised so far" />
            <Num path="campaign.match.goal" label="Goal" hint="0 hides the progress bar." />
          </div>
        </> : <p className="muted" style={{ margin: 0 }}>Off. Turn on to show the match line and progress under the headline.</p>}
      </Section>
    </div>
  </>;
}

/* ---------- Give button ---------- */
/* The Give button as the page draws it (runtime/instagive.css, .cta), as wide as on a 375px phone */
function GiveSample() {
  const { project } = useEd();
  const c = project.config, rc = resolveColors(c), k = cornersOf(c);
  const arrow = c.cta.arrow !== false;
  return (
    <div className={`give-eg${arrow ? "" : " plain"}`} aria-hidden="true"
      style={{ background: rc.primary, color: rc.onPrimary, borderRadius: k.r, fontFamily: `"${c.brand.fonts.body}", system-ui` }}>
      <span className="t"><strong>{c.cta.title}</strong>{c.cta.subtitle && <small>{c.cta.subtitle}</small>}</span>
      {arrow && <span className="go" style={{ background: rc.onPrimary, borderRadius: k.inner }}>
        <svg viewBox="0 0 24 24" style={{ stroke: rc.primary }}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </span>}
    </div>
  );
}

function CtaEditor() {
  const { project } = useEd();
  const [, setCorners] = useBind<Corners>("cta.corners");
  const [arrow, setArrow] = useBind<boolean | undefined>("cta.arrow");
  const now = cornersOf(project.config).id;
  return <>
    <Head title="Give button">On every story, in the reply form’s own words.</Head>
    <div className="ed-body">
      <Section title="Label">
        <Text path="cta.title" label="Title" max={22} hint="One line at 18px bold in the 260px column." />
        <Text path="cta.subtitle" label="Sub-line" warn={44} hint="A story can swap this line in its own settings. The title stays the same on every story, so the button reads as one action." />
        <GiveSample />
      </Section>
      <Section title="Shape">
        {/* on unless switched off, as the page reads it */}
        <Toggle label="Arrow on the right" desc="Switched off, the label sits in the middle of the button." checked={arrow !== false} onChange={setArrow} />
        <Field label="Corners" path="cta.corners" hint="Every button on the page follows: the mailer’s open button, the amounts and the checkout buttons.">
          <div className="faces shapes" role="radiogroup" aria-label="Corners">
            {CORNERS.map((k) => (
              <label key={k.id} className={`face${now === k.id ? " on" : ""}`}>
                <input type="radio" name="corners" value={k.id} checked={now === k.id} onChange={() => setCorners(k.id)} />
                <span className="sh" aria-hidden="true" style={{ borderRadius: Math.min(k.r / 2, 15) }} />
                <span className="nm">{k.label}</span>
                {now === k.id && <i aria-hidden="true">{Icon.check}</i>}
              </label>
            ))}
          </div>
        </Field>
      </Section>
    </div>
  </>;
}

/* ---------- Donation page ---------- */
export function Amounts({ label = "Amounts" }: { label?: string }) {
  const { project, update } = useEd();
  const d = project.config.donate;
  const set = (a: number[]) => update((x) => {
    x.config.donate.amounts = a;
    if (x.filled?.["donate.amounts"]) delete x.filled["donate.amounts"];
    if (x.config.donate.preselect != null && !a.includes(x.config.donate.preselect)) x.config.donate.preselect = null;
  }, "amounts");
  return (
    <Field label={label} path="donate.amounts" hint="The ask string from the client’s approved reply form. Six amounts, high to low, keep the 3×2 grid.">
      <div className="grid3">
        {d.amounts.map((v, i) => (
          <div key={i} className="row" style={{ gap: 4 }}>
            <input className="inp" type="number" min={1} value={v} onChange={(e) => set(d.amounts.map((x, j) => (j === i ? Number(e.target.value) : x)))} />
            <button type="button" className="btn sm icon ghost" aria-label="Remove amount" onClick={() => set(d.amounts.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        {d.amounts.length < 9 && <button type="button" className="btn sm" onClick={() => set([...d.amounts, Math.max(1, Math.round((d.amounts.at(-1) || 20) / 2))])}>Add</button>}
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <button type="button" className="btn sm ghost" onClick={() => set([...d.amounts].sort((a, b) => b - a))}>Sort high to low</button>
      </div>
    </Field>
  );
}

function DonateEditor() {
  const { project, update } = useEd();
  const d = project.config.donate;
  return <>
    <Head title="Gift page">After the last story on phones, beside the stories on desktop.</Head>
    <div className="ed-body">
      <Section title="Amounts">
        <Amounts />
        <Field label="Preselected amount" path="donate.preselect" hint="Leave it empty. Donors choose their own amount, so nothing starts selected.">
          <select className="sel" value={d.preselect ?? ""} onChange={(e) => update((x) => { x.config.donate.preselect = e.target.value ? Number(e.target.value) : null; })}>
            <option value="">None</option>
            {d.amounts.map((a) => <option key={a} value={a}>{d.currency.symbol}{a}</option>)}
          </select>
        </Field>
      </Section>
      <More block id="donate-more" note="Trust badges, giving options, currency, dedication, express buttons, links"
        paths={["donate.badges", "donate.badgesAlt", "donate.storiesLabel", "donate.widgetTitle", "donate.frequencies", "donate.currency", "donate.minimum", "donate.dedication", "donate.express", "donate.links", "donate.help"]}>
      <Section title="Header">
        <AssetField path="donate.badges" label="Trust badges" hint="Charity ratings and seals, one image." />
        <Text path="donate.badgesAlt" label="Badge alt text" hint="Name each badge." />
        <Text path="donate.storiesLabel" label="Stories row label" hint="Above the story circles." />
      </Section>
      <Section title="Giving options">
        <Text path="donate.widgetTitle" label="Widget title" />
        <div className="grid2">
          <Toggle path="donate.frequencies.once" label="One-time" />
          <Toggle path="donate.frequencies.monthly" label="Monthly" />
        </div>
        <div className="grid2">
          <Text path="donate.frequencies.onceLabel" label="One-time label" />
          <Text path="donate.frequencies.monthlyLabel" label="Monthly label" />
        </div>
        <Issues path="donate.frequencies" />
        <div className="grid3">
          <Text path="donate.currency.symbol" label="Symbol" />
          <Text path="donate.currency.code" label="Code" mono />
          <Text path="donate.currency.locale" label="Locale" mono />
        </div>
        <Num path="donate.minimum" label="Minimum gift" width={120} />
      </Section>
      <Section title="Dedication" right={<Toggle path="donate.dedication.enabled" label="Offer" />}>
        {d.dedication.enabled && <Field label="Types">
          <div className="lrows">
            {d.dedication.types.map((t, i) => (
              <div className="lrow two" key={i}>
                <input className="inp" value={t} onChange={(e) => update((x) => { x.config.donate.dedication.types[i] = e.target.value; }, "dedtypes")} />
                <button type="button" className="btn sm icon ghost" aria-label="Remove" onClick={() => update((x) => { x.config.donate.dedication.types.splice(i, 1); })}>×</button>
              </div>
            ))}
            <div><button type="button" className="btn sm" onClick={() => update((x) => { x.config.donate.dedication.types.push("In honor of"); })}>Add type</button></div>
          </div>
        </Field>}
      </Section>
      <Section title="Express buttons" lede="Shown above Donate. With mock checkout they open the checkout sheet.">
        <div className="grid2">
          <Toggle path="donate.express.googlePay" label="Google Pay" />
          <Toggle path="donate.express.paypal" label="PayPal" />
        </div>
      </Section>
      <Section title="Links">
        <LinkList path="donate.links" label="Footer links" />
        <LinkList path="donate.help" label="Help questions" hint="The help bar on desktop, a list on phones." />
      </Section>
      </More>
    </div>
  </>;
}

/* ---------- Checkout ---------- */
function CheckoutEditor() {
  const { project, update } = useEd();
  const c = project.config;
  return <>
    <Head title="Checkout">A sheet on phones, a dialog on larger screens. Mock it for client review, or hand off to the client’s payment page.</Head>
    <div className="ed-body">
      <Section title="Payment">
        <Seg value={c.payment.mode} onChange={(v) => update((d) => { d.config.payment.mode = v; })} options={[
          { value: "mock", label: "Mock checkout" }, { value: "redirect", label: "Hand off to payment page" },
        ]} />
        {c.payment.mode === "redirect" ? <>
          <Text path="payment.url" label="Payment URL" mono multiline rows={3} hint="Tokens are filled and URL-encoded when the donor presses Donate." />
          <Tokens path="payment.url" tokens={["{amount}", "{frequency}", "{appeal}", "{campaign}", "{currency}", "{method}", "{dedicationType}", "{dedicationName}", "{org}"]} />
          <Toggle path="payment.newTab" label="Open in a new tab" />
        </> : <p className="muted" style={{ margin: 0 }}>The sheet shows the gift, the appeal code and the pay buttons. Paying goes straight to the thank-you. No payment is taken.</p>}
      </Section>
      <More block id="checkout-more" note="Sheet copy, payment buttons, card marks" paths={["checkout", "donate.checkoutMethods", "donate.cardMarks", "donate.cardMarksAlt"]}>
      <Section title="Sheet copy">
        <Text path="checkout.title" label="Title" />
        <Text path="checkout.lineItem" label="Line item" hint="{campaign} is replaced with the campaign name." />
        <Text path="checkout.fine" label="Fine print" multiline rows={2} />
      </Section>
      <Section title="Methods">
        <Issues path="donate.checkoutMethods" />
        <div className="grid2">
          <div className="stack"><Toggle path="donate.checkoutMethods.applePay" label="Wallet button" /><Text path="donate.checkoutMethods.applePayLabel" label="Label" /></div>
          <div className="stack"><Toggle path="donate.checkoutMethods.card" label="Card button" /><Text path="donate.checkoutMethods.cardLabel" label="Label" /></div>
        </div>
        <AssetField path="donate.cardMarks" label="Card marks" hint="Accepted card logos, one strip." />
        <Text path="donate.cardMarksAlt" label="Card marks alt text" />
      </Section>
      </More>
    </div>
  </>;
}

/* ---------- Thank-you ---------- */
export function Signoff({ label = "Three lines" }: { label?: string }) {
  const { project, update } = useEd();
  const lines = project.config.thanks.signoff;
  return (
    <Field label={label} path="thanks.signoff" hint="A closing, the signer (bold) and their title.">
      <div className="stack" style={{ gap: 6 }}>
        {[0, 1, 2].map((i) => (
          <input key={i} className="inp" value={lines[i] ?? ""} placeholder={["With thanks,", "Name Surname", "Title, Organization"][i]} aria-label={["Closing", "Signer", "Signer’s title"][i]}
            onChange={(e) => update((d) => { d.config.thanks.signoff[i] = e.target.value; if (d.filled?.["thanks.signoff"]) delete d.filled["thanks.signoff"]; }, "signoff" + i)} />
        ))}
      </div>
    </Field>
  );
}

function ThanksEditor() {
  return <>
    <Head title="Thank-you">The receipt shows the gift, the method and the appeal code.</Head>
    <div className="ed-body">
      <Section title="Message">
        <Text path="thanks.body" label="Body" multiline rows={3} hint="{amount} is shown in bold." />
        <Tokens path="thanks.body" tokens={["{amount}", "{campaign}", "{org}"]} />
      </Section>
      <Section title="Sign-off">
        <Signoff />
      </Section>
      <More block id="thanks-more" note="Title, receipt note, watch-again link" paths={["thanks.title", "thanks.receiptNote", "thanks.again"]}>
      <Section title="Title and footer">
        <Rich path="thanks.title" label="Title" warn={30} />
        <Text path="thanks.receiptNote" label="Receipt note" />
        <Text path="thanks.again" label="Watch-again link" />
      </Section>
      </More>
    </div>
  </>;
}
