/* The QR code: what it encodes, how it looks, and where it sits on the print art. */
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { api, fileUrl } from "../api.ts";
import { ColorField, Field, Icon, Issues, Section, Select, Text, More } from "../fields.tsx";
import { useEd } from "../store.ts";
import { Head } from "./index.tsx";

export const qrFiles = (file: string) => ({ svg: file, png: file.replace(/\.svg$/, ".png"), rounded: file.replace(/\.svg$/, "-rounded.svg") });

function estimate(url: string, level: "L" | "M" | "Q" | "H") {
  try { const q = QRCode.create(url, { errorCorrectionLevel: level }); return { version: q.version, modules: q.modules.size }; }
  catch { return null; }
}

/* Decode the generated PNG in the browser, where BarcodeDetector exists */
function useVerify(src: string | null, expect: string | null) {
  const [state, set] = useState<"idle" | "ok" | "bad" | "unsupported">("idle");
  useEffect(() => {
    set("idle");
    const BD = (window as any).BarcodeDetector;
    if (!src || !expect) return;
    if (!BD) { set("unsupported"); return; }
    let live = true;
    const img = new Image();
    img.onload = async () => {
      try {
        const found = await new BD({ formats: ["qr_code"] }).detect(img);
        if (live) set(found.some((f: any) => f.rawValue === expect) ? "ok" : "bad");
      } catch { if (live) set("unsupported"); }
    };
    img.src = src;
    return () => { live = false; };
  }, [src, expect]);
  return state;
}

export function QrEditor() {
  const { project, slug, update, patchQuiet, toast, select } = useEd();
  const c = project.config;
  const [busy, setBusy] = useState(false);
  const est = useMemo(() => estimate(c.build.baseUrl, c.qr.level), [c.build.baseUrl, c.qr.level]);
  const files = c.qr.file ? qrFiles(c.qr.file) : null;
  const verified = useVerify(files ? fileUrl(slug, files.png) : null, c.qr.url);
  const stale = !!c.qr.url && c.qr.url !== c.build.baseUrl;

  const generate = async () => {
    setBusy(true);
    try {
      const r = await api.qr(slug, { url: c.build.baseUrl, ink: c.qr.ink, level: c.qr.level });
      update((d) => { d.config.qr.file = r.file; d.config.qr.version = r.version; d.config.qr.url = r.url; });
      toast(`QR code generated: version ${r.version}, ${r.modules}×${r.modules} modules.`);
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };

  const burn = async (i: number) => {
    const p = c.mailer.pieces[i];
    if (!p.qr || !c.qr.url) return;
    try {
      const { asset } = await api.burnQr(slug, { pieceId: p.id, img: p.imgSource || p.img, spot: p.qr, url: c.qr.url, ink: c.qr.ink, level: c.qr.level });
      patchQuiet((d) => { d.assets[asset.path] = asset; });
      update((d) => { const q = d.config.mailer.pieces[i]; q.imgSource = q.imgSource || q.img; q.img = asset.path; });
      toast(`QR placed on ${p.name}.`);
    } catch (e: any) { toast(e.message); }
  };
  const unburn = (i: number) => update((d) => { const q = d.config.mailer.pieces[i]; if (q.imgSource) { q.img = q.imgSource; q.imgSource = null; } });

  return <>
    <Head title="QR code">Printed on the mailer. It opens the published stories.</Head>
    <div className="ed-body">
      <Section title="Destination">
        <Text path="build.baseUrl" label="Published URL" mono hint="Where the export will live. The code is made from it. Shorter URLs give a smaller, easier-to-scan code." />
        {est && <div className="chips">
          <span className={`chip ${est.version <= 3 ? "ok" : "warn"}`}>Version {est.version} · {est.modules}×{est.modules} modules</span>
          <span className="chip">{c.build.baseUrl.length} characters</span>
        </div>}
        <Issues path="build.baseUrl" />
      </Section>
      <Section title="Code" right={<button className={`btn sm ${stale || !c.qr.file ? "accent" : ""}`} disabled={busy || !/^https?:\/\//.test(c.build.baseUrl)} onClick={generate}>{Icon.refresh}{c.qr.file ? "Regenerate" : "Generate"}</button>}>
        <Issues path="qr.url" /><Issues path="qr.file" /><Issues path="qr.version" />
        {!files && <p className="muted" style={{ margin: 0 }}>The code is made for you as soon as the published URL above is the campaign’s real address, and again whenever that address changes.</p>}
        {files && (
          <div className="row" style={{ alignItems: "flex-start", gap: 16 }}>
            <img src={fileUrl(slug, files.svg)} alt="Generated QR code" style={{ width: 132, height: 132, boxShadow: "0 0 0 1px var(--line)", borderRadius: 4, background: "var(--warmth)" }} />
            <div className="stack" style={{ gap: 8 }}>
              <span className="mono" style={{ wordBreak: "break-all" }}>{c.qr.url}</span>
              <span className={`chip ${verified === "ok" ? "ok" : verified === "bad" ? "err" : ""}`}>
                {verified === "ok" ? <>{Icon.check}Decodes to the URL</> : verified === "bad" ? "Doesn’t decode to the URL" : verified === "unsupported" ? "Decode check needs Chrome" : "Checking…"}
              </span>
              <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                <a className="btn sm" href={fileUrl(slug, files.svg)} download>SVG</a>
                <a className="btn sm" href={fileUrl(slug, files.png)} download>PNG</a>
                <a className="btn sm" href={fileUrl(slug, files.rounded)} download>Rounded SVG</a>
              </div>
              <small className="muted">Hand the SVG to print production. The page and the mailer view use the same file.</small>
            </div>
          </div>
        )}
      </Section>
      {c.mailer.enabled && (
        <Section title="On the print art" lede="If the art doesn’t have the code yet, place it into the hotspot you marked on the piece.">
          {c.mailer.pieces.some((p) => p.qr) ? (
            <div className="plist">
              {c.mailer.pieces.map((p, i) => p.qr && (
                <div key={p.id} className="pli">
                  <img src={fileUrl(slug, p.img)} alt="" />
                  <b>{p.name}</b>
                  <span className="spacer" />
                  {p.imgSource ? <>
                    <span className="chip ok">Placed</span>
                    <button className="btn sm" onClick={() => burn(i)} disabled={!c.qr.url}>Update</button>
                    <button className="btn sm ghost" onClick={() => unburn(i)}>Remove</button>
                  </> : <button className="btn sm" onClick={() => burn(i)} disabled={!c.qr.url}>Place code</button>}
                </div>
              ))}
            </div>
          ) : <Field hint={<>No piece has a QR hotspot yet. Mark one in <button className="btn sm" onClick={() => select("mailer")}>Printed mailer</button>.</>}>{null}</Field>}
        </Section>
      )}
      <More block id="qr-look" note="Ink color, error correction" paths={["qr.ink", "qr.level"]}>
      <Section title="Look">
        <div className="grid2">
          <ColorField path="qr.ink" label="Ink" hint="Dark on white. Keep contrast high." />
          <Select path="qr.level" label="Error correction" options={[
            { value: "L", label: "L · smallest (print)" }, { value: "M", label: "M · 15%" }, { value: "Q", label: "Q · 25%" }, { value: "H", label: "H · 30%" },
          ]} hint="L keeps the code small on clean print." />
        </div>
      </Section>
      </More>
    </div>
  </>;
}
