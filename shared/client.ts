/* What belongs to the client, not to one appeal: the name, brand, gift form, checkout, thank-you and payment
   page. A saved client is these parts kept on their own; a new campaign takes them and keeps its own copy,
   stories, mailer and QR code. */
import type { Config } from "./schema.ts";

export function copyClientParts(to: Config, from: Config) {
  const x = structuredClone(from);
  to.lang = x.lang; to.org = x.org; to.brand = x.brand; to.donate = x.donate; to.checkout = x.checkout;
  to.thanks = x.thanks; to.payment = x.payment; to.strings = x.strings;
  to.campaign.appealTooltip = x.campaign.appealTooltip;
  to.qr.ink = x.qr.ink; to.qr.level = x.qr.level;
}

/* Project files those parts point at (logos, badges, card marks) */
export function clientFileRefs(t: Config): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") { if (/^(assets|uploads|qr)\/[^\s]+\.[a-z0-9]{2,5}$/i.test(v)) out.add(v); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk([t.brand, t.donate, t.checkout, t.thanks]);
  return [...out];
}

export const sameName = (a: string, b: string) => {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return !!n(a) && n(a) === n(b);
};
