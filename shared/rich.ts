/* Rich strings: config copy may carry <em> (emphasis is color, not italics). The builder edits them with *asterisks*. */

export const escapeHtml = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* Keep only <em>, <b>, <strong> and <br>; escape everything else. */
export function sanitizeRich(s: string): string {
  return escapeHtml(s).replace(/&lt;(\/?)(em|b|strong)&gt;/gi, "<$1$2>").replace(/&lt;br\s*\/?&gt;/gi, "<br>");
}

export const stripTags = (s: string) => String(s ?? "").replace(/<[^>]+>/g, "");

/* "Help us raise *$50,000* by [DATE]."  <->  "Help us raise <em>$50,000</em> by [DATE]." */
export const starsToEm = (s: string) => String(s ?? "").replace(/\*([^*]+)\*/g, "<em>$1</em>");
export const emToStars = (s: string) => String(s ?? "").replace(/<em>(.*?)<\/em>/gi, "*$1*");

export function fillTokens(s: string, vals: Record<string, string>): string {
  return String(s ?? "").replace(/\{(\w+)\}/g, (m, k) => (k in vals ? vals[k] : m));
}

export function slugify(s: string): string {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "project";
}
