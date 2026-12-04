// Builds the site before a push. Run:
//   node scripts/build.mjs           builds the blog, updates GitHub stars and contributions, stamps cache versions,
//                                    writes sitemap.xml, llms.txt and previews.json
//   node scripts/build.mjs --check   changes nothing, and exits 1 if a version, a generated part of a
//                                    page, the sitemap or llms.txt is stale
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

const { categories, details } = await import("../books.mjs");
const { esc, fill, longDate, shortDate } = await import("./html.mjs");
const books = categories.flatMap((c) => c.books);

// The home page's Recent list shows the book I am reading and the book I finished last.
const home = join(ROOT, "index.html");
const reading = books.find((b) => b.reading);
const finished = books.filter((b) => b.finished).sort((a, b) => b.finished.localeCompare(a.finished))[0];
const bookRow = (kind, b, end, after = "") => `\n        <li><span class="recent-kind muted">${kind}</span><a class="title" href="/bookshelf.html#${b.slug}">${esc(b.title)}</a>${end}${after}</li>`;
// The finished book's line shows as a preview, cut at a word. "Full note" goes to the book's note page
// when it has one. Otherwise, when the line was cut, "Read on the shelf" opens the book.
const PREVIEW = 110; // characters
function notePreview(b) {
  if (!b.note) return "";
  const cut = b.note.length > PREVIEW ? `${b.note.slice(0, b.note.lastIndexOf(" ", PREVIEW)).replace(/[\s,.;:]+$/, "")}…` : b.note;
  const link = b.post ? [`/blog/${b.post}.html`, "Full note"] : cut !== b.note && [`/bookshelf.html#${b.slug}`, "Read on the shelf"];
  const more = link ? ` <a href="${link[0]}">${link[1]} <span aria-hidden="true">→</span></a>` : "";
  return `<p class="recent-note muted">${esc(cut)}${more}</p>`;
}
const homeHtml = fill(readFileSync(home, "utf8"), "recent-book", [
  reading && bookRow("Reading", reading, `<span class="muted">${esc(reading.author)}</span>`),
  finished && bookRow("Finished", finished, `<time class="muted" datetime="${finished.finished}">${shortDate(finished.finished)}</time>`, notePreview(finished)),
].filter(Boolean).join(""));

// bookshelf.html carries every book and note as a plain list, for readers and crawlers without
// JavaScript. bookshelf.js replaces it with the drawn shelf.
const shelfPage = join(ROOT, "bookshelf.html");
const shelfList = categories.map((c) => `
      <h2>${esc(c.name)}</h2>
      <ul>
${c.books.map((b) => `        <li id="${b.slug}"><cite>${esc(b.title)}</cite> <span class="muted">${esc(details(b))}</span>${b.note ? `<h3 class="book-note-heading">My thoughts</h3><p class="book-note">${esc(b.note)}</p>` : ""}${b.post ? ` <a href="/blog/${b.post}.html">Full note <span aria-hidden="true">→</span></a>` : ""}</li>`).join("\n")}
      </ul>`).join("");
const shelfHtml = fill(readFileSync(shelfPage, "utf8"), "shelf-list", `\n      <div class="shelf-list">${shelfList}\n      </div>`);

// The projects list shows each GitHub repo's star count once it reaches MIN_STARS. A full build
// fetches the counts into scripts/stars.json. --check and an offline build use the saved counts.
const MIN_STARS = 5;
const starsFile = join(ROOT, "scripts", "stars.json");
const stars = existsSync(starsFile) ? JSON.parse(readFileSync(starsFile, "utf8")) : {};
const projectsPage = join(ROOT, "projects.html");
const REPO_LINK = /(<a class="row-link" href="https:\/\/github\.com\/([\w.-]+\/[\w.-]+)">GitHub)(?: <span class="stars">[^<]*<\/span>)?<\/a>/g;
const projectsSource = readFileSync(projectsPage, "utf8");
if (!check) {
  for (const [, , repo] of projectsSource.matchAll(REPO_LINK)) {
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}`, { headers: { accept: "application/vnd.github+json" } });
      if (res.ok) stars[repo] = (await res.json()).stargazers_count;
    } catch {} // offline: keep the saved count
  }
}
// The Projects page opens with my GitHub contributions for the last year, one square per day, read
// from GitHub's public calendar. A full build fetches it into scripts/contributions.json.
const GITHUB_USER = "rk68";
const contribFile = join(ROOT, "scripts", "contributions.json");
let contrib = existsSync(contribFile) ? JSON.parse(readFileSync(contribFile, "utf8")) : null;
if (!check) {
  try {
    const res = await fetch(`https://github.com/users/${GITHUB_USER}/contributions`, { headers: { "x-requested-with": "XMLHttpRequest" } });
    if (res.ok) {
      const html = await res.text();
      const tips = new Map([...html.matchAll(/for="(contribution-day-component-[\d-]+)"[^>]*>(\w+) contributions? on/g)].map((m) => [m[1], m[2] === "No" ? 0 : Number(m[2])]));
      const days = [...html.matchAll(/data-date="([\d-]+)" id="(contribution-day-component-[\d-]+)" data-level="(\d)"/g)]
        .map(([, date, id, level]) => [date, tips.get(id) ?? 0, Number(level)]).sort((a, b) => a[0].localeCompare(b[0]));
      if (days.length > 300) contrib = { total: days.reduce((n, d) => n + d[1], 0), days };
    }
  } catch {} // offline: keep the saved calendar
}
function contributionsChart({ total, days }) {
  const CELL = 10, GAP = 3, TOP = 14;
  const first = new Date(`${days[0][0]}T12:00:00Z`).getUTCDay(); // the calendar starts on a Sunday
  const cells = days.map(([date, count, level], i) => {
    const x = Math.floor((i + first) / 7) * (CELL + GAP), y = TOP + ((i + first) % 7) * (CELL + GAP);
    return `<rect class="l${level}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2"><title>${count || "No"} contribution${count === 1 ? "" : "s"} on ${longDate(date)}</title></rect>`;
  });
  // A month label sits above the first week that starts in that month.
  const months = days.flatMap(([date], i) => {
    const d = new Date(`${date}T12:00:00Z`);
    if ((i + first) % 7 || d.getUTCDate() > 7 || i < 7) return [];
    return [`<text x="${Math.floor((i + first) / 7) * (CELL + GAP)}" y="9">${d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</text>`];
  });
  const width = Math.ceil((days.length + first) / 7) * (CELL + GAP) - GAP;
  return `
    <figure class="contributions">
      <div class="contrib-scroll"><svg viewBox="0 0 ${width} ${TOP + 7 * (CELL + GAP) - GAP}" role="img" aria-label="${total} GitHub contributions in the last year, one square per day">${months.join("")}${cells.join("")}</svg></div>
      <figcaption class="muted">${total.toLocaleString("en-GB")} contributions on <a href="https://github.com/${GITHUB_USER}">GitHub</a> in the last year</figcaption>
    </figure>`;
}
const projectsHtml = fill(projectsSource.replace(REPO_LINK, (_, open, repo) =>
  `${open}${stars[repo] >= MIN_STARS ? ` <span class="stars">★ ${stars[repo]}</span>` : ""}</a>`), "contributions", contrib ? contributionsChart(contrib) : "");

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
contents.set(projectsPage, projectsHtml);
contents.set(starsFile, `${JSON.stringify(stars, null, 2)}\n`);
if (contrib) contents.set(contribFile, `${JSON.stringify(contrib)}\n`);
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

// llms.txt (llmstxt.org) lists the site's pages for AI tools, each with its title and description.
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const info = (p) => {
  const html = contents.get(join(ROOT, p));
  const title = unesc(/<title>([^<]*)<\/title>/.exec(html)[1].replace(/ · Rishi Kalra$/, ""));
  const description = unesc(/<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? "");
  const date = /article:published_time" content="([^"]+)"/.exec(html)?.[1] ?? "";
  return { title, description, date, line: `- [${title}](${url(p)})${description ? `: ${description}` : ""}` };
};
const group = (test) => pages.filter(test).map(info).sort((a, b) => b.date.localeCompare(a.date)).map((i) => i.line).join("\n");
const llms = join(ROOT, "llms.txt");
contents.set(llms, `# Rishi Kalra

> ${info("index.html").description}

The bookshelf page lists every book with my notes on some of them. Each post and note is also in
full in the RSS feed: ${SITE}/feed.xml

## Pages

${group((p) => !p.includes("/") && p !== "index.html")}

## Writing

${group((p) => p.startsWith("blog/"))}

## Projects

${group((p) => p.startsWith("projects/"))}
`);

// previews.json gives site.js a title, line and picture for each page and book, for the card that
// shows when a reader points at a link to one of them in running text.
const ogImage = (html) => /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1].replace(SITE, "");
const previews = Object.fromEntries([
  ...pages.filter((p) => p !== "index.html").map((p) => {
    const { title, description } = info(p);
    return [`/${p}`, { title, description, image: ogImage(contents.get(join(ROOT, p))) }];
  }),
  ...books.map((b) => [`/bookshelf.html#${b.slug}`, { title: b.title, description: details(b), image: `/media/books/${b.slug}.webp`, cover: true }]),
]);
contents.set(join(ROOT, "previews.json"), `${JSON.stringify(previews)}\n`);

const stale = [...contents].filter(([f, text]) => !existsSync(f) || readFileSync(f, "utf8") !== text).map(([f]) => f);
if (check) {
  for (const f of stale) console.log(`stale   ${relative(ROOT, f)}`);
  if (stale.length) { console.log("run node scripts/build.mjs"); process.exit(1); }
  console.log("up to date");
} else {
  for (const f of stale) writeFileSync(f, contents.get(f));
  console.log(`stamped ${stale.length} file(s) and wrote sitemap.xml and llms.txt`);
}
