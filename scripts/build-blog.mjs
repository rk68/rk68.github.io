// Builds the blog from blog/posts/*.md: one page per post at blog/<name>.html, the list at blog.html,
// and the RSS feed at feed.xml. It also fills the latest post and note in the home page's Recent list.
// A post starts with front matter:
//   title, date, summary   required
//   type: note             a short note, listed under Notes, not a full post
//   image                  picture for the blog list
//   og                     1200x630 image for link previews. Without one, og-card.mjs draws a card.
//   updated                date of a real revision
// In the text, ^[a side remark] becomes a handwritten margin note beside its line on wide screens,
// and an indented aside where it stands on narrow ones.
// A book in books.mjs links to its note or post with `post: <name>`, and the page names the book.
// scripts/build.mjs runs this, then stamps cache versions. Run after editing a post:
//   node scripts/build.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { categories } from "../books.mjs";
import { esc, fill, longDate, shortDate } from "./html.mjs";
import { marked } from "./marked.js";
import { card } from "./og-card.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const POSTS = join(ROOT, "blog", "posts");
const SITE = "https://rk68.github.io";
const BLOG_DESCRIPTION = "Writing on agents and how I build software with them, and short notes on books and ideas.";
// Draws ```mermaid blocks in the browser, in the site's colours. Loaded only on pages that have one, and
// only when a diagram comes near the screen: the library is about 200 KB and would slow the first paint.
const MERMAID = `<script type="module">
  const diagrams = [...document.querySelectorAll("pre.mermaid")];
  const seen = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    const { default: mermaid } = await import("https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs");
    mermaid.initialize({ startOnLoad: false, theme: "base", themeVariables: {
      darkMode: true, background: "#000000", fontFamily: getComputedStyle(document.body).fontFamily,
      primaryColor: "#0d1117", primaryTextColor: "#f2f2f2", primaryBorderColor: "#2a2a30",
      lineColor: "#5cc8ff", secondaryColor: "#0d1117", tertiaryColor: "#06080b",
      clusterBkg: "#06080b", clusterBorder: "#2a2a30", edgeLabelBackground: "#000000" } });
    await mermaid.run({ nodes: diagrams });
  }, { rootMargin: "800px 0px" });
  diagrams.forEach((d) => seen.observe(d));
</script>`;

// Reading time at 230 words a minute. Code blocks are left out, because readers skim them.
const minutes = (markdown) => Math.max(1, Math.round(markdown.replace(/```[\s\S]*?```/g, "").split(/\s+/).filter(Boolean).length / 230));

// `title` is the bare name. The browser tab adds the site name, the link preview does not.
function page({ title, description, path, type = "website", og = "/media/og/default.jpg", body, head = "", extra = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} · Rishi Kalra</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${SITE}${path}">
  <link rel="alternate" type="application/rss+xml" title="Rishi Kalra · Blog" href="/feed.xml">
  <meta property="og:type" content="${type}">
  <meta property="og:site_name" content="Rishi Kalra">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${SITE}${path}">
  <meta property="og:image" content="${SITE}${og}">
  <meta name="twitter:card" content="summary_large_image">${head}
  <meta name="theme-color" content="#fff9ed">
  <link rel="icon" href="/favicon.svg?v=2" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2">
  <link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/style.css?v=">
  <script src="/site.js?v=1"></script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <header>
    <a href="/">Rishi Kalra</a>
    <nav aria-label="Site"><a href="/projects.html">Projects</a><a href="/research.html">Research</a><a href="/blog.html" aria-current="page">Blog</a><a href="/bookshelf.html">Books</a></nav>
  </header>
  <main id="main">
${body}
  </main>
  <footer><div data-contacts></div></footer>${extra}
  <!-- Cloudflare Web Analytics --><script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "1d3c0c6d1e2d470d8ef8dece7f6b7ff4"}'></script>
</body>
</html>
`;
}

function parse(file) {
  const text = readFileSync(join(POSTS, file), "utf8");
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new Error(`${file}: no front matter`);
  const meta = Object.fromEntries(m[1].split("\n").map((l) => l.split(/:\s(.*)/s).slice(0, 2).map((x) => x.trim())));
  for (const key of ["title", "date", "summary"]) if (!meta[key]) throw new Error(`${file}: no ${key}`);
  if (meta.type && meta.type !== "note") throw new Error(`${file}: type must be note or left out`);
  return { ...meta, note: meta.type === "note", name: file.replace(/\.md$/, ""), markdown: text.slice(m[0].length) };
}

// A ```mermaid block becomes a diagram; the source stays in the page for readers without JavaScript.
const renderer = new marked.Renderer();
const code = renderer.code.bind(renderer);
renderer.code = (token) => (token.lang === "mermaid" ? `<pre class="mermaid">${esc(token.text)}</pre>\n` : code(token));
marked.use({
  extensions: [{
    name: "sidenote",
    level: "inline",
    start: (src) => src.indexOf("^["),
    tokenizer(src) {
      const m = /^\^\[([^\]]+)\]/.exec(src);
      if (m) return { type: "sidenote", raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(token) {
      return `<span class="sidenote" role="note">${this.parser.parseInline(token.tokens)}</span>`;
    },
  }],
});
// Tables scroll sideways on narrow screens.
renderer.table = ((table) => (token) => `<div class="table-wrap">${table(token)}</div>`)(renderer.table.bind(renderer));

// Section headings (h2 and h3) get ids and a "#" link, so a reader can link to one section. A post
// with three or more h2 sections gets a contents list after its lede.
const slug = (text) => text.toLowerCase().replace(/<[^>]+>|[`*_'’]/g, "").replace(/&\w+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
let headingIds = [];
renderer.heading = function (token) {
  const inner = this.parser.parseInline(token.tokens);
  if (token.depth !== 2 && token.depth !== 3) return `<h${token.depth}>${inner}</h${token.depth}>\n`;
  const id = headingIds.shift();
  return `<h${token.depth} id="${id}">${inner}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${token.depth}>\n`;
};
function sections(markdown) {
  const seen = new Map();
  return marked.lexer(markdown).filter((t) => t.type === "heading" && (t.depth === 2 || t.depth === 3)).map((t) => {
    const base = slug(t.text) || "section";
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { depth: t.depth, text: t.text, id: n ? `${base}-${n + 1}` : base };
  });
}

// Width and height of a PNG, GIF, JPEG or WebP file, read from its header.
function imageSize(buf) {
  if (buf.toString("ascii", 1, 4) === "PNG") return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  if (buf.toString("ascii", 0, 3) === "GIF") return [buf.readUInt16LE(6), buf.readUInt16LE(8)];
  if (buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X") return [buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1];
    if (chunk === "VP8L") { const b = buf.readUInt32LE(21); return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1]; }
    if (chunk === "VP8 ") return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i < buf.length; ) {
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  throw new Error("unknown image format");
}

// Images and videos in a post get width and height, so the page does not jump as they load. A video
// takes its size from its poster. A `?v=` cache version on the link is ignored here.
function addSizes(html, file) {
  return html.replace(/<(img|video)\b[^>]*>/g, (tag, name) => {
    const attrs = tag.match(name === "video" ? /\sposter="([^"]+)"/ : /\ssrc="([^"]+)"/);
    if (/\swidth=/.test(tag) || !attrs || /^https?:/.test(attrs[1])) return tag;
    const link = attrs[1].split("?")[0];
    const path = link.startsWith("/") ? join(ROOT, link) : resolve(ROOT, "blog", link);
    let size;
    try { size = imageSize(readFileSync(path)); } catch (err) { throw new Error(`${file}: ${attrs[1]}: ${err.message}`); }
    return tag.replace(/^<(img|video)/, `<$1 width="${size[0]}" height="${size[1]}"`);
  });
}

const posts = readdirSync(POSTS).filter((f) => f.endsWith(".md")).map(parse).sort((a, b) => b.date.localeCompare(a.date));
const books = categories.flatMap((c) => c.books);
for (const b of books.filter((b) => b.post)) {
  const post = posts.find((p) => p.name === b.post);
  if (!post) throw new Error(`books.mjs: ${b.slug}: no post blog/posts/${b.post}.md`);
  post.book = b;
}

const FOLLOW = `      <p class="post-follow muted">New posts and notes by <a href="/feed.xml">RSS</a> or on <a href="https://x.com/rish0x">X</a>.</p>`;
// Each post ends with links to the posts either side of it by date.
const neighbour = (p, dir) => p ? `<a class="post-${dir}" href="/blog/${p.name}.html">${dir === "newer" ? "Newer" : "Older"}: ${esc(p.title)}</a>` : "";
for (const [i, post] of posts.entries()) {
  post.og ??= card(post);
  const heads = sections(post.markdown);
  headingIds = heads.map((h) => h.id);
  const html = addSizes(marked.parse(post.markdown, { renderer, gfm: true }), post.name);
  post.html = html;
  const h2s = heads.filter((h) => h.depth === 2);
  const toc = h2s.length < 3 ? "" : `      <nav class="toc" aria-label="Contents">
        <p class="toc-title">Contents</p>
        <ol>
${h2s.map((h) => `          <li><a href="#${h.id}">${marked.parseInline(h.text)}</a></li>`).join("\n")}
        </ol>
      </nav>
`;
  const kind = post.note ? `<a href="/blog.html#notes">Note</a>` : `<a href="/blog.html">Blog</a>`;
  const on = post.book ? ` · On <a href="/bookshelf.html#${post.book.slug}"><cite>${esc(post.book.title)}</cite></a>` : "";
  const body = `    <div class="read-progress" aria-hidden="true"></div>
    <article class="post">
      <p class="post-meta muted">${kind}${on} · <time datetime="${post.date}">${longDate(post.date)}</time>${post.updated ? ` · Updated <time datetime="${post.updated}">${longDate(post.updated)}</time>` : ""} · ${minutes(post.markdown)} min read</p>
      <h1>${esc(post.title)}</h1>
      <p class="post-lede">${esc(post.summary)}</p>
${toc}${html}
${posts.length > 1 ? `      <nav class="post-nav" aria-label="More posts">${neighbour(posts[i + 1], "older")}${neighbour(posts[i - 1], "newer")}</nav>\n` : ""}${FOLLOW}
    </article>`;
  // Search engines and link previews read the date and author from these tags.
  const path = `/blog/${post.name}.html`;
  const posting = {
    "@context": "https://schema.org", "@type": "BlogPosting", headline: post.title, description: post.summary,
    datePublished: post.date, dateModified: post.updated ?? post.date, url: `${SITE}${path}`, mainEntityOfPage: `${SITE}${path}`,
    image: `${SITE}${post.og ?? "/media/og/default.jpg"}`, author: { "@type": "Person", name: "Rishi Kalra", url: `${SITE}/` },
  };
  const head = `
  <meta property="article:published_time" content="${post.date}">${post.updated ? `
  <meta property="article:modified_time" content="${post.updated}">` : ""}
  <meta property="article:author" content="${SITE}/">
  <script type="application/ld+json">${JSON.stringify(posting).replace(/</g, "\\u003c")}</script>`;
  writeFileSync(join(ROOT, "blog", `${post.name}.html`), page({
    title: post.title, description: post.summary, path, type: "article", og: post.og, body, head,
    extra: post.markdown.includes("```mermaid") ? `\n  ${MERMAID}` : "",
  }));
}

const full = posts.filter((p) => !p.note);
const notes = posts.filter((p) => p.note);
// Each post row is its picture, its title and summary, then the date. A post without an image gets
// an empty cell so the titles still line up. Notes are shorter rows with no picture.
const postRow = (p) => `      <li>
        ${p.image ? `<img class="row-thumb" src="${esc(p.image)}" width="480" height="300" alt="" loading="lazy">` : '<span class="row-thumb"></span>'}
        <div>
          <a class="title" href="/blog/${p.name}.html">${esc(p.title)}</a>
          <div class="muted">${esc(p.summary)}</div>
        </div>
        <div class="muted"><time datetime="${p.date}">${longDate(p.date)}</time><br>${minutes(p.markdown)} min read</div>
      </li>`;
const noteRow = (p) => `      <li>
        <div class="row"><a class="title" href="/blog/${p.name}.html">${esc(p.title)}</a><time class="muted" datetime="${p.date}">${longDate(p.date)}</time></div>
        <div class="muted">${esc(p.summary)}</div>
      </li>`;
const notesList = notes.length ? `
    <h2 id="notes">Notes</h2>
    <ul class="items">
${notes.map(noteRow).join("\n")}
    </ul>` : "";
writeFileSync(join(ROOT, "blog.html"), page({
  // The blog list's link preview shows the newest full post's image.
  title: "Blog", description: BLOG_DESCRIPTION, path: "/blog.html", og: full[0]?.og,
  body: `    <h1>Blog</h1>
    <p class="muted">${BLOG_DESCRIPTION} Follow by <a href="/feed.xml">RSS</a>.</p>
    <ul class="items link-rows">
${full.map(postRow).join("\n")}
    </ul>${notesList}`,
}));

// The feed carries each full post and note. Feed readers show it away from the site, so links become
// absolute and the "#" links beside headings are dropped.
const feedHtml = (post) => post.html
  .replace(/<a class="anchor"[^>]*>#<\/a>/g, "")
  .replace(/\?v=(?=")/g, "") // the feed is not stamped, so empty cache versions go
  .replace(/(src|href|poster)="\.\.\//g, `$1="${SITE}/`)
  .replace(/(src|href|poster)="\/(?!\/)/g, `$1="${SITE}/`)
  .replace(/href="#/g, `href="${SITE}/blog/${post.name}.html#`)
  .replaceAll("]]>", "]]]]><![CDATA[>");
const items = posts.map((p) => `    <item>
      <title>${esc(p.title)}</title>
      <link>${SITE}/blog/${p.name}.html</link>
      <guid>${SITE}/blog/${p.name}.html</guid>
      <pubDate>${new Date(`${p.date}T12:00:00Z`).toUTCString()}</pubDate>
      <dc:creator>Rishi Kalra</dc:creator>${p.note ? "\n      <category>Note</category>" : ""}
      <description>${esc(p.summary)}</description>
      <content:encoded><![CDATA[${feedHtml(p)}]]></content:encoded>
    </item>`).join("\n");
writeFileSync(join(ROOT, "feed.xml"), `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Rishi Kalra · Blog</title>
    <link>${SITE}/blog.html</link>
    <description>${BLOG_DESCRIPTION}</description>
    <language>en-gb</language>
    <image>
      <url>${SITE}/apple-touch-icon.png</url>
      <title>Rishi Kalra · Blog</title>
      <link>${SITE}/blog.html</link>
    </image>
    <atom:link href="${SITE}/feed.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`);

// The home page's Recent list shows the newest full post and the newest note.
const recent = (kind, p) => p ? `\n        <li><span class="recent-kind muted">${kind}</span><a class="title" href="/blog/${p.name}.html">${esc(p.title)}</a><time class="muted" datetime="${p.date}">${shortDate(p.date)}</time></li>` : "";
const home = join(ROOT, "index.html");
let homeHtml = readFileSync(home, "utf8");
homeHtml = fill(homeHtml, "recent-post", recent("Post", full[0]));
homeHtml = fill(homeHtml, "recent-note", recent("Note", notes[0]));
writeFileSync(home, homeHtml);

console.log(`built ${full.length} post(s), ${notes.length} note(s), blog.html and feed.xml`);
