// Draws a 1200x630 link preview card for a post or note that has no `og` image: its kind, title, and
// either the book it is about (with the cover) or its summary, in the site's paper colours.
// Each card is saved as media/og/cards/<name>.<hash>.png. The hash covers everything drawn, so a
// changed card gets a new file name, which also makes X and others fetch the new image. A card that
// exists is not drawn again, so only a machine that adds or changes a card needs rsvg-convert and
// dwebp (brew install librsvg webp).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { esc } from "./html.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "media", "og", "cards");
const W = 1200, H = 630, LEFT = 80;
const PAPER = "#fff9ed", INK = "#2e3536", MUTED = "#545e60", RULE = "#ddd3c2";
const FONT = "Avenir Next, Avenir, Helvetica Neue, sans-serif";
const COVER = { x: 850, y: 90, w: 270, maxH: 400 };

// SVG text does not wrap, so lines break at words by an estimated width. Text past `max` lines ends
// with an ellipsis.
function wrap(text, size, width, max) {
  const perLine = Math.floor(width / (size * 0.52));
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && (line + " " + word).length > perLine) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length > max) { lines.length = max; lines[max - 1] = lines[max - 1].replace(/[\s,.;:]*\S*$/, "") + "…"; }
  return lines;
}

const text = (lines, y, size, lineHeight, attrs) => lines.map((l, i) => `<text x="${LEFT}" y="${y + i * lineHeight}" font-size="${size}" ${attrs}>${esc(l)}</text>`).join("\n  ");

// Width and height of a PNG, read from its header.
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

// `cover` is null, or the cover image as { href, size }.
function svg({ kind, title, summary, book }, cover) {
  const width = cover ? COVER.x - LEFT - 60 : W - 2 * LEFT;
  const titleLines = wrap(title, 60, width, 3);
  const afterTitle = 215 + titleLines.length * 72;
  const detail = book
    ? text([...wrap(`On ${book.title}`, 28, width, 2), ...wrap(`by ${book.author}`, 28, width, 1)], afterTitle, 28, 38, `fill="${MUTED}"`)
    : text(wrap(summary, 30, width, 3), afterTitle, 30, 42, `fill="${MUTED}"`);
  let image = "";
  if (cover) {
    const h = Math.min(COVER.maxH, Math.round((COVER.w * cover.size[1]) / cover.size[0]));
    image = `<rect x="${COVER.x + 8}" y="${COVER.y + 10}" width="${COVER.w}" height="${h}" fill="${INK}" opacity=".25" filter="url(#shadow)"/>
  <image x="${COVER.x}" y="${COVER.y}" width="${COVER.w}" height="${h}" preserveAspectRatio="xMidYMid slice" href="${cover.href}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">
  <defs><filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter></defs>
  <rect width="${W}" height="${H}" fill="${PAPER}"/>
  <text x="${LEFT}" y="130" font-size="22" letter-spacing="4" font-weight="600" fill="${MUTED}">${kind.toUpperCase()}</text>
  ${text(titleLines, 210, 60, 72, `font-weight="600" fill="${INK}"`)}
  ${detail}
  <line x1="${LEFT}" y1="530" x2="${W - LEFT}" y2="530" stroke="${RULE}" stroke-width="2"/>
  <text x="${LEFT}" y="578" font-size="26" xml:space="preserve"><tspan font-weight="600" fill="${INK}">Rishi Kalra</tspan><tspan fill="${MUTED}"> · rk68.github.io</tspan></text>
  ${image}
</svg>
`;
}

// Returns the card's site path, for the page's og:image.
export function card(post) {
  const input = { kind: post.note ? "Note" : "Post", title: post.title, summary: post.summary, book: post.book && { title: post.book.title, author: post.book.author } };
  const coverFile = post.book && join(ROOT, "media", "books", `${post.book.slug}.webp`);
  const cover = coverFile && existsSync(coverFile) ? coverFile : null;
  const hash = createHash("sha256").update(svg(input, cover && { href: "", size: [2, 3] })).update(cover ? readFileSync(cover) : "").digest("hex").slice(0, 8);
  const file = `${post.name}.${hash}.png`;
  mkdirSync(DIR, { recursive: true });
  if (!existsSync(join(DIR, file))) draw(input, cover, join(DIR, file));
  // Earlier cards for this post are no longer linked from anywhere.
  for (const old of readdirSync(DIR)) if (old.startsWith(`${post.name}.`) && old !== file) unlinkSync(join(DIR, old));
  return `/media/og/cards/${file}`;
}

function draw(input, coverFile, path) {
  const tmp = mkdtempSync(join(tmpdir(), "og-card-"));
  try {
    let cover = null;
    if (coverFile) {
      execFileSync("dwebp", ["-quiet", coverFile, "-o", join(tmp, "cover.png")]);
      const png = readFileSync(join(tmp, "cover.png"));
      cover = { href: `data:image/png;base64,${png.toString("base64")}`, size: pngSize(png) };
    }
    execFileSync("rsvg-convert", ["-w", String(W), "-h", String(H), "-o", path], { input: svg(input, cover) });
  } catch (err) {
    throw new Error(`could not draw ${path}: ${err.message}. Install the tools with: brew install librsvg webp`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
