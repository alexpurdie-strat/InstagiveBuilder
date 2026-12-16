/* Step editors. Each one edits a slice of the config; the preview follows the selected step. */
import type { ReactNode } from "react";
import { contrast, resolveColors } from "../../shared/color.ts";
import { BODY_FONTS, HAND_FONTS, TITLE_FONTS } from "../../shared/fonts.ts";
import { Icon, AssetField, ColorField, Field, Issues, LinkList, Num, Rich, Section, Select, Seg, Text, Toggle, useBind } from "../fields.tsx";
import { parseStoryStep } from "../JourneyRail.tsx";
import { useEd } from "../store.ts";
import { MailerEditor } from "./Mailer.tsx";
import { PublishEditor } from "./Publish.tsx";
import { QrEditor } from "./Qr.tsx";
import { StoryEditor } from "./Story.tsx";

export function Head({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <div className="ed-head"><h2>{title}</h2>{children && <p>{children}</p>}</div>;
}

export function Editor() {
  const { step } = useEd();
  const s = parseStoryStep(step);
  let body: ReactNode;
  if (s) body = <StoryEditor key={step} setIdx={s.set} idx={s.idx} />;
  else body = ({
    brand: <BrandEditor />, campaign: <CampaignEditor />, mailer: <MailerEditor />, qr: <QrEditor />, cta: <CtaEditor />,
    donate: <DonateEditor />, checkout: <CheckoutEditor />, thanks: <ThanksEditor />, publish: <PublishEditor />,
  } as Record<string, ReactNode>)[step] ?? <BrandEditor />;
  return <aside className="editor" aria-label="Step settings">{body}</aside>;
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
    <Head title="Client brand">The client’s logos, colors and type. The stories, gift page and mailer all use them.</Head>
    <div className="ed-body">
      <Section title="Organization" right={<button className="btn sm" onClick={() => autofill("website")}>{Icon.wand}Fill from the client’s website</button>}>
        <Text path="org.name" label="Name" warn={24} hint="Shown in the story header next to the mark." />
        <div className="grid2">
          <Text path="org.shortName" label="Short name" hint="Page title and receipts." />
          <Text path="org.siteUrl" label="Website" mono />
        </div>
      </Section>
      <Section title="Logos" lede="Use the client’s files exactly as supplied: no redrawing or recoloring. Transparent PNG or SVG, trimmed close to the artwork.">
        <AssetField path="brand.logoColor" label="Color logo" hint="Top of the donation page." />
        <AssetField path="brand.mark" label="Compact mark" bg="dark" hint="Story header, over video. A square or near-square symbol." />
        <AssetField path="brand.logoWhite" label="White logo" bg="primary" hint="Mailer splash, on the primary color." />
      </Section>
      <Section title="Colors" right={<div className="chips"><Ratio a={rc.onPrimary} b={rc.primary} min={4.5} label="Give label" /><Ratio a="#FFFFFF" b={rc.link} min={4.5} label="Links" /></div>}>
        <ColorField path="brand.colors.primary" label="Primary" hint="The Give button, progress, selected amounts and the title bar." />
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
      </Section>
      <Section title="Type" lede="One family carries all four styles: big light, bold, compact bold and small.">
        <Select path="brand.fonts.body" label="Typeface" options={BODY_FONTS} />
        <div className="grid2">
          <Select path="brand.fonts.mailerTitle" label="Mailer title" options={TITLE_FONTS} />
          <Select path="brand.fonts.handwriting" label="Scan note" options={HAND_FONTS} />
        </div>
        <div style={{ fontFamily: `"${c.brand.fonts.body}", system-ui`, padding: "12px 14px", borderRadius: 8, background: rc.tint, color: rc.ink }}>
          <div style={{ fontWeight: 300, fontSize: 30, lineHeight: 1.08 }}>Help us raise <span style={{ color: rc.emphasis }}>$50,000</span></div>
          <div style={{ fontWeight: 700, fontSize: 18, marginTop: 8 }}>Yes! I want to help</div>
          <div style={{ fontSize: 13, color: rc.body }}>Small text for help links and fine print.</div>
        </div>
      </Section>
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
        <Text path="campaign.appealTooltip" label="Explanation" multiline rows={3} />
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
function CtaEditor() {
  const { project } = useEd();
  const c = project.config;
  const rc = resolveColors(c);
  return <>
    <Head title="Give button">On every story, in the reply form’s own words.</Head>
    <div className="ed-body">
      <Section title="Label">
        <Text path="cta.title" label="Title" max={22} hint="One line at 18px bold in the 260px column." />
        <Text path="cta.subtitle" label="Sub-line" warn={44} />
        <div style={{ background: rc.primary, color: rc.onPrimary, borderRadius: 4, padding: "12px 16px", fontFamily: `"${c.brand.fonts.body}", system-ui`, width: 260 }}>
          <div style={{ fontWeight: 700, fontSize: 18, lineHeight: 1.3 }}>{c.cta.title}</div>
          <div style={{ fontSize: 13, opacity: 0.92 }}>{c.cta.subtitle}</div>
        </div>
      </Section>
      <Section title="Rules">
        <p className="muted" style={{ margin: 0 }}>Every story carries the same ask. A story can swap the sub-line in its own settings, but the title stays fixed so the button reads as one action across the set.</p>
      </Section>
    </div>
  </>;
}

/* ---------- Donation page ---------- */
function Amounts() {
  const { project, update } = useEd();
  const d = project.config.donate;
  const set = (a: number[]) => update((x) => {
    x.config.donate.amounts = a;
    if (x.config.donate.preselect != null && !a.includes(x.config.donate.preselect)) x.config.donate.preselect = null;
  }, "amounts");
  return (
    <Field label="Amounts" path="donate.amounts" hint="The ask string from the client’s approved reply form. Six amounts, high to low, keep the 3×2 grid.">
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
      <Section title="Header">
        <AssetField path="donate.badges" label="Trust badges" hint="Charity ratings and seals, one image." />
        <Text path="donate.badgesAlt" label="Badge alt text" hint="Name each badge." />
        <Text path="donate.storiesLabel" label="Stories row label" hint="Above the story circles." />
      </Section>
      <Section title="Gift widget">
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
        <Amounts />
        <Field label="Preselected amount" path="donate.preselect" hint="Leave it empty. Donors choose their own amount, so nothing starts selected.">
          <select className="sel" value={d.preselect ?? ""} onChange={(e) => update((x) => { x.config.donate.preselect = e.target.value ? Number(e.target.value) : null; })}>
            <option value="">None</option>
            {d.amounts.map((a) => <option key={a} value={a}>{d.currency.symbol}{a}</option>)}
          </select>
        </Field>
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
    </div>
  </>;
}

/* ---------- Thank-you ---------- */
function ThanksEditor() {
  const { project, update } = useEd();
  const t = project.config.thanks;
  return <>
    <Head title="Thank-you">The receipt shows the gift, the method and the appeal code.</Head>
    <div className="ed-body">
      <Section title="Message">
        <Rich path="thanks.title" label="Title" warn={30} />
        <Text path="thanks.body" label="Body" multiline rows={3} hint="{amount} is shown in bold." />
        <Tokens path="thanks.body" tokens={["{amount}", "{campaign}", "{org}"]} />
      </Section>
      <Section title="Sign-off" lede="Three lines: a closing, the signer (bold) and their title.">
        {[0, 1, 2].map((i) => (
          <input key={i} className="inp" value={t.signoff[i] ?? ""} placeholder={["With thanks,", "Name Surname", "Title, Organization"][i]}
            onChange={(e) => update((d) => { d.config.thanks.signoff[i] = e.target.value; }, "signoff" + i)} />
        ))}
      </Section>
      <Section title="Footer">
        <Text path="thanks.receiptNote" label="Receipt note" />
        <Text path="thanks.again" label="Watch-again link" />
      </Section>
    </div>
  </>;
}
