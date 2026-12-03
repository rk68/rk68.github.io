// Builds the site before a push. Run:
//   node scripts/build.mjs           builds the blog, stamps cache versions, writes sitemap.xml
//   node scripts/build.mjs --check   changes nothing, and exits 1 if a version, a generated part of a
//                                    page or the sitemap is stale
// Each local link with a `?v=` query gets a short hash of the linked file, so a changed file always
// gets a new URL and browsers never keep an old copy. Links without `?v=` are left alone.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://rk68.github.io";
const check = process.argv.includes("--check");

if (!check) await import("./build-blog.mjs");

const { categories } = await import("../books.mjs");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const books = categories.flatMap((c) => c.books);
const fill = (html, marker, inner) => {
  const re = new RegExp(`(<!-- ${marker} -->)[\\s\\S]*?(\\n *<!-- /${marker} -->)`);
  if (!re.test(html)) throw new Error(`no <!-- ${marker} --> marker`);
  return html.replace(re, `$1${inner}$2`);
};

// The home page's Recent list shows the book I am reading and the book I finished last.
const home = join(ROOT, "index.html");
const reading = books.find((b) => b.reading);
const finished = books.filter((b) => b.finished).sort((a, b) => b.finished.localeCompare(a.finished))[0];
const monthYear = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const bookRow = (kind, b, end, after = "") => `\n        <li><span class="recent-kind muted">${kind}</span><a class="title" href="/bookshelf.html#${b.slug}">${esc(b.title)}</a>${end}${after}</li>`;
// The finished book's note shows as a preview, cut at a word, with a link to the full note on the shelf.
const PREVIEW = 110; // characters
function notePreview(b) {
  if (!b.note) return "";
  const cut = b.note.length > PREVIEW ? `${b.note.slice(0, b.note.lastIndexOf(" ", PREVIEW)).replace(/[\s,.;:]+$/, "")}…` : b.note;
  const more = cut === b.note ? "" : ` <a href="/bookshelf.html#${b.slug}">Full note <span aria-hidden="true">→</span></a>`;
  return `<p class="recent-note muted">${esc(cut)}${more}</p>`;
}
const homeHtml = fill(readFileSync(home, "utf8"), "recent-book", [
  reading && bookRow("Reading", reading, `<span class="muted">${esc(reading.author)}</span>`),
  finished && bookRow("Finished", finished, `<time class="muted" datetime="${finished.finished}">${monthYear(finished.finished)}</time>`, notePreview(finished)),
].filter(Boolean).join(""));

// bookshelf.html carries every book and note as a plain list, for readers and crawlers without
// JavaScript. bookshelf.js replaces it with the drawn shelf.
const shelfPage = join(ROOT, "bookshelf.html");
const shelfList = categories.map((c) => `
      <h2>${esc(c.name)}</h2>
      <ul>
${c.books.map((b) => `        <li id="${b.slug}"><cite>${esc(b.title)}</cite> <span class="muted">${esc(b.author)}, ${b.year}${b.reading ? " · Currently reading" : ""}</span>${b.note ? `<p>${esc(b.note)}</p>` : ""}</li>`).join("\n")}
      </ul>`).join("");
const shelfHtml = fill(readFileSync(shelfPage, "utf8"), "shelf-list", `\n      <div class="shelf-list">${shelfList}\n      </div>`);

// Pages and the files they load. media/, fonts/ and scripts/ hold no links that need stamping.
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".") || ["media", "fonts", "scripts", "node_modules"].includes(e.name)) return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? walk(path) : [path];
  });
}
const files = walk(ROOT).filter((f) => /\.(html|css|js|mjs)$/.test(f));

const contents = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
contents.set(home, homeHtml);
contents.set(shelfPage, shelfHtml);
const read = (f) => contents.get(f) ?? readFileSync(f);
const hash = (f) => createHash("sha256").update(read(f)).digest("hex").slice(0, 8);
// A link starts after a quote or bracket, or after a space or comma inside a srcset list.
const LINK = /(["'(\s,])(\/[^"'()\s?#,]+)\?v=[\w.-]*/g;

// A file's hash depends on the versions stamped inside it (bookshelf.js links books.mjs), so stamp
// until nothing changes.
for (let pass = 0, changed = true; changed; pass++) {
  if (pass > 10) throw new Error("cache versions did not settle: two files link each other");
  changed = false;
  for (const f of files) {
    const before = contents.get(f);
    const after = before.replace(LINK, (m, quote, path) => {
      const target = join(ROOT, path);
      return existsSync(target) ? `${quote}${path}?v=${hash(target)}` : m;
    });
    if (after !== before) { contents.set(f, after); changed = true; }
  }
}

const pages = files.filter((f) => f.endsWith(".html") && !f.endsWith("404.html")).map((f) => relative(ROOT, f)).sort();
const url = (p) => `${SITE}/${p === "index.html" ? "" : p}`;
// Each page's last change date, for the sitemap. scripts/lastmod.json keeps a hash of each page with
// cache versions removed, so a page gets today's date only when its own content changes. Dates are
// stored rather than read from git, so committing does not make the --check run stale.
const lastmodFile = join(ROOT, "scripts", "lastmod.json");
const known = existsSync(lastmodFile) ? JSON.parse(readFileSync(lastmodFile, "utf8")) : {};
const today = new Date().toISOString().slice(0, 10);
const lastmod = Object.fromEntries(pages.map((p) => {
  const h = createHash("sha256").update(contents.get(join(ROOT, p)).replace(/\?v=[\w.-]*/g, "")).digest("hex").slice(0, 8);
  return [p, known[p]?.hash === h ? known[p] : { hash: h, lastmod: today }];
}));
contents.set(lastmodFile, JSON.stringify(lastmod, null, 2) + "\n");

const sitemap = join(ROOT, "sitemap.xml");
contents.set(sitemap, `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${url(p)}</loc><lastmod>${lastmod[p].lastmod}</lastmod></url>`).join("\n")}
</urlset>
`);

const stale = [...contents].filter(([f, text]) => !existsSync(f) || readFileSync(f, "utf8") !== text).map(([f]) => f);
if (check) {
  for (const f of stale) console.log(`stale   ${relative(ROOT, f)}`);
  if (stale.length) { console.log("run node scripts/build.mjs"); process.exit(1); }
  console.log("up to date");
} else {
  for (const f of stale) writeFileSync(f, contents.get(f));
  console.log(`stamped ${stale.length} file(s) and wrote sitemap.xml`);
}
