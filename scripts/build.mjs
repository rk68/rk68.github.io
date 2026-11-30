// Builds the site before a push. Run:
//   node scripts/build.mjs           builds the blog, stamps cache versions, writes sitemap.xml
//   node scripts/build.mjs --check   changes nothing, and exits 1 if a version or the sitemap is stale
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

// The home page's Recent list shows the book marked `reading: true` in books.mjs.
const home = join(ROOT, "index.html");
const { categories } = await import("../books.mjs");
const book = categories.flatMap((c) => c.books).find((b) => b.reading);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const bookRow = book ? `\n        <li><span class="recent-kind muted">Reading</span><a class="title" href="/bookshelf.html#${book.slug}">${esc(book.title)}</a><span class="muted">${esc(book.author)}</span></li>` : "";
const homeHtml = readFileSync(home, "utf8").replace(/(<!-- recent-book -->)[\s\S]*?(\n *<!-- \/recent-book -->)/, `$1${bookRow}$2`);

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
const sitemap = join(ROOT, "sitemap.xml");
contents.set(sitemap, `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${url(p)}</loc></url>`).join("\n")}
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
