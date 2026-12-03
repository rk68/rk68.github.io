// Small helpers shared by the build scripts.

export const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Dates are YYYY-MM-DD strings. Noon UTC keeps the day the same in every time zone.
const date = (d, opts) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
export const shortDate = (d) => date(d, { month: "short", year: "numeric" });
export const longDate = (d) => date(d, { day: "numeric", month: "long", year: "numeric" });

// Replaces what sits between <!-- name --> and <!-- /name --> in a page, keeping the markers.
export function fill(html, marker, inner) {
  const re = new RegExp(`(<!-- ${marker} -->)[\\s\\S]*?(\\n *<!-- /${marker} -->)`);
  if (!re.test(html)) throw new Error(`no <!-- ${marker} --> marker`);
  return html.replace(re, (_, open, close) => `${open}${inner}${close}`);
}
