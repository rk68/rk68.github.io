import { categories, details } from "/books.mjs?v=867d48ee";

// Each book is a 3D box: the spine faces the reader and the cover is hinged on its right edge,
// turned 90 degrees away. Opening a book lifts a copy of it off the shelf into a dialog and turns it
// so the cover faces the reader. The shelf itself never moves.

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// Spines carry the first author's surname, as printed books do.
const surname = (author) => author.split(/ and | with /)[0].split(" ").pop();

function size(book) {
  // Heights vary a little per book, as on a real shelf. The hash keeps each height stable, and
  // books in one series share a height.
  const hash = [...(book.series ?? book.slug)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7);
  const height = 15 + (hash % 6) * 0.35;
  const spine = Math.min(3.6, 1.7 + book.pages / 560);
  const cover = height * 0.66;
  return { height, spine, cover };
}

function render(book, category) {
  const { height, spine, cover } = size(book);
  const li = document.createElement("li");
  li.className = ["book", book.reading && "reading", book.favourite && "favourite"].filter(Boolean).join(" ");
  li.dataset.category = category;
  li.dataset.slug = book.slug;
  // Sizes are in em, so the copy in the dialog scales with its font size.
  li.style.cssText = `--bg:${book.bg};--fg:${book.fg};--h:${height}em;--spine:${spine}em;--cover:${cover}em`;
  li.innerHTML = `<button type="button" aria-haspopup="dialog" aria-label="${esc(book.title)} by ${esc(book.author)}${book.favourite ? ", one of my favourites" : ""}${book.reading ? ", currently reading" : ""}">
    <span class="book-box">
      <span class="spine"><span class="spine-title">${esc(book.title)}</span><span class="spine-author">${esc(surname(book.author))}</span></span>
      <span class="cover"><span class="cover-title">${esc(book.title)}</span><span class="cover-author">${esc(book.author)}</span></span>
    </span>
  </button>`;
  li.book = book;
  return li;
}

// A downloaded cover image replaces the drawn cover. Without one, the drawn cover stays. Covers load
// when a book is pointed at, focused or opened, so the page does not fetch every cover up front.
function loadCover(li) {
  if (li.coverRequested) return;
  li.coverRequested = true;
  const img = new Image();
  img.className = "cover-img";
  img.alt = "";
  img.decoding = "async";
  // The book may be open in the dialog when its cover arrives, so the copy gets the image too.
  img.onload = () => {
    for (const cover of document.querySelectorAll(`[data-slug="${li.book.slug}"] .cover`)) cover.append(img.cloneNode());
  };
  img.src = `/media/books/${li.book.slug}.webp`;
}

// One shelf, laid out in rows. A labelled divider starts each category.
const root = document.querySelector("[data-shelves]");
const shelf = document.createElement("div");
shelf.className = "shelf";
const items = [];
for (const category of categories) {
  const divider = document.createElement("li");
  divider.className = category.upcoming ? "divider upcoming" : "divider";
  divider.dataset.category = category.name;
  divider.innerHTML = `<b>${category.books.length}</b><span>${esc(category.name)}</span>`;
  divider.width = 3; // card plus margins, in rem, as set in style.css
  items.push(divider);
  for (const book of category.books) {
    const li = render(book, category.name);
    li.width = size(book).spine;
    items.push(li);
  }
}
// Stats count the books I have read. The one I am reading and the ones I want to read are listed after.
const all = categories.flatMap((c) => c.books.map((book) => ({ book, upcoming: c.upcoming })));
const read = all.filter(({ book, upcoming }) => !upcoming && !book.reading).map(({ book }) => book);
const reading = all.filter(({ book }) => book.reading).length;
const wanted = all.filter(({ upcoming }) => upcoming).length;
const notes = all.filter(({ book }) => book.note).length;
const pages = Math.round(read.reduce((n, b) => n + b.pages, 0) / 100) * 100;
const stats = document.createElement("div");
stats.className = "shelf-stats muted";
stats.innerHTML = `<p>${[`${read.length} books read`, `about ${pages.toLocaleString("en-GB")} pages`, reading && `${reading} reading`, wanted && `${wanted} to read`, notes && `${notes} with my thoughts`].filter(Boolean).join(" · ")}</p>`;
const unread = items.filter((it) => it.book && all.find((a) => a.book === it.book).upcoming);
// With one unread book left there is nothing to pick between.
if (unread.length > 1) {
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "shelf-pick";
  pick.textContent = "Pick one for me";
  // A random book I want to read comes off the shelf, never the one already open.
  pick.addEventListener("click", () => {
    const choices = unread.filter((li) => li !== current);
    const li = choices[Math.floor(Math.random() * choices.length)];
    li.scrollIntoView({ block: "center" });
    open(li);
  });
  stats.append(pick);
}
// Chips above the shelf dim every book outside the chosen category. The shelf keeps its layout.
const filters = document.createElement("div");
filters.className = "shelf-filters";
filters.setAttribute("role", "group");
filters.setAttribute("aria-label", "Show one category");
filters.innerHTML = ["All", ...categories.map((c) => c.name)].map((name, i) => `<button type="button" aria-pressed="${i === 0}" data-category="${esc(name)}">${esc(name)}</button>`).join("");
filters.addEventListener("click", (e) => {
  const chip = e.target.closest("button");
  if (!chip) return;
  for (const b of filters.children) b.setAttribute("aria-pressed", b === chip);
  const name = chip.dataset.category;
  shelf.classList.toggle("filtered", name !== "All");
  for (const it of items) it.classList.toggle("match", it.dataset.category === name);
});
root.replaceChildren(stats, filters, shelf); // drops the plain list the page ships with

const GAP = 3; // px between items, as set in style.css
let laidOutWidth = 0;
function layout() {
  // The bookcase pads its inside, so the rows get the width between the side panels.
  const style = getComputedStyle(shelf);
  const width = shelf.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (width === laidOutWidth) return;
  laidOutWidth = width;
  // Rows are zoomed by --shelf-scale, so one rem inside a row is that much narrower on screen.
  const scale = parseFloat(style.getPropertyValue("--shelf-scale")) || 1;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) * scale;
  const rows = [[]];
  let used = 0;
  for (const item of items) {
    const w = item.width * rem + GAP * scale;
    let row = rows.at(-1);
    if (row.length && used + w > width) {
      // A divider never ends a row: it moves down with its first book.
      const carry = row.at(-1).classList.contains("divider") ? [row.pop()] : [];
      rows.push(carry);
      row = carry;
      used = carry.reduce((n, it) => n + it.width * rem + GAP * scale, 0);
    }
    row.push(item);
    used += w;
  }
  shelf.replaceChildren(...rows.map((row) => {
    const ul = document.createElement("ul");
    ul.className = "shelf-row";
    ul.append(...row);
    return ul;
  }));
}
layout();
new ResizeObserver(layout).observe(shelf);

// A title too long for its spine drops to a smaller size, as printed spines do.
// Measure again once Inter loads, because the fallback font is narrower.
function fitSpines() {
  const text = document.createRange();
  for (const title of root.querySelectorAll(".spine-title:not(.long)")) {
    text.selectNodeContents(title);
    if (text.getBoundingClientRect().height > title.getBoundingClientRect().height + 0.5) title.classList.add("long");
  }
}
fitSpines();
document.fonts.ready.then(fitSpines);

// The open book: a copy of the book flies from its place on the shelf to the dialog and turns to
// show its cover, with the details on a card beside it. The book's place on the shelf stays empty
// until the copy flies back.
const dialog = document.createElement("dialog");
dialog.className = "book-dialog";
dialog.setAttribute("aria-labelledby", "book-dialog-title");
dialog.innerHTML = `<div class="book-slot"></div><div class="book-card"><button type="button" class="book-close" aria-label="Close">×</button><div class="book-card-body"></div></div>`;
document.body.append(dialog);
const slot = dialog.querySelector(".book-slot");
const card = dialog.querySelector(".book-card");

const EASE = "cubic-bezier(.3, .7, .2, 1)";
const FLAT = "translateZ(0px) rotateY(0deg)";
const moving = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
let current = null; // the shelf book that is open
let stage = null; // its copy in the dialog
let turned = ""; // the copy's transform with the cover forward
let closing = false;
let running = [];
function play(el, frames, options) {
  const animation = el.animate(frames, { easing: EASE, ...options });
  running.push(animation);
  return animation;
}

// The transform that puts the copy exactly over the book on the shelf.
function onShelf(li) {
  const from = li.querySelector(".book-box").getBoundingClientRect();
  const to = stage.getBoundingClientRect();
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.height / to.height})`;
}

function open(li, fly = true) {
  for (const a of running) a.cancel();
  running = [];
  current?.classList.remove("out");
  current = li;
  loadCover(li);
  const { book } = li;
  const { height, spine, cover } = size(book);
  // The copy is as tall as fits, and on a narrow screen leaves room for the card under it.
  const maxHeight = innerWidth < 640 ? innerHeight * 0.42 : Math.min(innerHeight * 0.72, 460);
  const fontSize = Math.min(maxHeight / height, (innerWidth - 48) / cover);
  stage = document.createElement("div");
  stage.className = book.reading ? "book-float reading" : "book-float";
  stage.dataset.slug = book.slug;
  stage.style.cssText = `${li.style.cssText};font-size:${fontSize}px`;
  stage.title = "Put it back";
  const box = li.querySelector(".book-box").cloneNode(true);
  turned = `translateZ(${-spine * fontSize}px) rotateY(-90deg)`;
  box.style.transform = turned;
  stage.append(box);
  slot.replaceChildren(stage);
  card.querySelector(".book-card-body").innerHTML = `<h2 id="book-dialog-title">${esc(book.title)}</h2><p class="muted">${esc(details(book))}</p>${book.note ? `<h3 class="book-note-heading">My thoughts</h3><p class="book-note">${esc(book.note)}</p>` : ""}${book.post ? `<a class="shelf-more" href="/blog/${book.post}.html">Full note <span aria-hidden="true">→</span></a>` : ""}`;
  if (!dialog.open) dialog.showModal();
  li.classList.add("out");
  // The address names the open book, so a link to /bookshelf.html#<slug> opens that book.
  history.replaceState(null, "", `#${book.slug}`);
  if (!moving()) return;
  if (fly) {
    play(stage, [{ transform: onShelf(li) }, { transform: "none" }], { duration: 600 });
    play(box, [{ transform: FLAT }, { transform: turned }], { duration: 600 });
    play(card, [{ opacity: 0, transform: "translateY(.5rem)" }, { opacity: 1, transform: "none" }], { duration: 350, delay: 200, fill: "backwards" });
    play(dialog, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, pseudoElement: "::backdrop" });
  } else {
    play(stage, [{ opacity: 0, transform: "translateY(.75rem)" }, { opacity: 1, transform: "none" }], { duration: 250 });
  }
}

// Puts the book back. The copy flies back to its place when that place is on screen, and fades
// otherwise.
async function close() {
  if (!current || closing) return;
  const li = current;
  closing = true;
  if (moving()) {
    const rect = li.querySelector(".book-box").getBoundingClientRect();
    const fade = { duration: 250, fill: "forwards" };
    play(card, [{ opacity: 1 }, { opacity: 0 }], fade);
    play(dialog, [{ opacity: 1 }, { opacity: 0 }], { ...fade, duration: 450, pseudoElement: "::backdrop" });
    let last;
    if (rect.bottom > 0 && rect.top < innerHeight) {
      play(stage, [{ transform: "none" }, { transform: onShelf(li) }], { duration: 450, fill: "forwards" });
      last = play(stage.firstChild, [{ transform: turned }, { transform: FLAT }], { duration: 450, fill: "forwards" });
    } else {
      last = play(stage, [{ opacity: 1 }, { opacity: 0 }], fade);
    }
    await last.finished.catch(() => {});
  }
  closing = false;
  if (current !== li) return; // another book opened meanwhile
  dialog.close();
}

// Runs however the dialog closes, including when the browser closes it on a second Escape.
dialog.addEventListener("close", () => {
  for (const a of running) a.cancel();
  running = [];
  if (!current) return;
  current.classList.remove("out");
  current.querySelector("button").focus({ preventScroll: true });
  current = null;
  history.replaceState(null, "", location.pathname);
});
dialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  close();
});
// A click outside the card, on the book or on the close button puts the book back.
dialog.addEventListener("click", (e) => {
  if (e.target === dialog || e.target === slot || e.target.closest(".book-float, .book-close")) close();
});

const linked = items.find((it) => it.book?.slug === decodeURIComponent(location.hash.slice(1)));
if (linked) {
  linked.scrollIntoView({ block: "center" });
  open(linked);
}

root.addEventListener("click", (e) => {
  const li = e.target.closest(".book");
  if (li) open(li);
});
for (const type of ["pointerover", "focusin"]) {
  root.addEventListener(type, (e) => {
    const li = e.target.closest(".book");
    if (li) loadCover(li);
  });
}

// Left and right arrows open the previous or next book, from the open or focused one.
const books = items.filter((it) => it.book);
document.addEventListener("keydown", (e) => {
  if (closing || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
  const from = current ?? document.activeElement?.closest?.(".book");
  if (!from) return;
  const next = books[books.indexOf(from) + (e.key === "ArrowRight" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  open(next, !current); // fly only when no book is open yet
});
