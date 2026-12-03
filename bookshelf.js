import { categories } from "/books.mjs?v=1f79f69f";

// Each book is a 3D box: the spine faces the reader and the cover is hinged on its right edge,
// turned 90 degrees away. Opening a book turns the box so the cover faces the reader.
const TILT = 62; // degrees the open book turns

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
  const rad = (TILT * Math.PI) / 180;
  const open = spine * Math.cos(rad) + cover * Math.sin(rad);
  return { height, spine, cover, open };
}

function render(book) {
  const { height, spine, cover, open } = size(book);
  const li = document.createElement("li");
  li.className = book.reading ? "book reading" : "book";
  li.style.cssText = `--bg:${book.bg};--fg:${book.fg};--h:${height}rem;--spine:${spine}rem;--cover:${cover}rem;--open:${open}rem;--tilt:${-TILT}deg`;
  li.innerHTML = `<button type="button" aria-expanded="false" aria-label="${esc(book.title)} by ${esc(book.author)}${book.reading ? ", currently reading" : ""}">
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
  img.onload = () => li.querySelector(".cover").append(img);
  img.src = `/media/books/${li.book.slug}.webp`;
}

// One shelf, laid out in rows. A labelled divider starts each category. Each row keeps an empty
// stretch at its end as wide as the widest cover, so an opening book pushes only the rest of its
// own row along and never moves a book onto another row.
const root = document.querySelector("[data-shelves]");
const shelf = document.createElement("div");
shelf.className = "shelf";
const items = [];
let reserve = 0; // rem
for (const category of categories) {
  const divider = document.createElement("li");
  divider.className = category.upcoming ? "divider upcoming" : "divider";
  divider.innerHTML = `<b>${category.books.length}</b><span>${esc(category.name)}</span>`;
  divider.width = 3; // card plus margins, in rem, as set in style.css
  items.push(divider);
  for (const book of category.books) {
    const li = render(book);
    const { spine, open } = size(book);
    li.width = spine;
    reserve = Math.max(reserve, open - spine);
    items.push(li);
  }
}
// Stats count the books I have read. The one I am reading and the ones I want to read are listed after.
const all = categories.flatMap((c) => c.books.map((book) => ({ book, upcoming: c.upcoming })));
const read = all.filter(({ book, upcoming }) => !upcoming && !book.reading).map(({ book }) => book);
const reading = all.filter(({ book }) => book.reading).length;
const wanted = all.filter(({ upcoming }) => upcoming).length;
const pages = Math.round(read.reduce((n, b) => n + b.pages, 0) / 100) * 100;
const stats = document.createElement("p");
stats.className = "shelf-stats muted";
stats.textContent = [`${read.length} books read`, `about ${pages.toLocaleString("en-GB")} pages`, reading && `${reading} reading`, wanted && `${wanted} to read`].filter(Boolean).join(" · ");

const caption = document.createElement("p");
caption.className = "shelf-caption";
caption.setAttribute("aria-live", "polite");
root.replaceChildren(stats, shelf, caption); // drops the plain list the page ships with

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
  const limit = width - reserve * rem;
  const rows = [[]];
  let used = 0;
  for (const item of items) {
    const w = item.width * rem + GAP * scale;
    let row = rows.at(-1);
    if (row.length && used + w > limit) {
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

let current = null;
function select(li) {
  if (current) {
    current.classList.remove("open");
    current.querySelector("button").setAttribute("aria-expanded", "false");
  }
  current = li === current ? null : li;
  caption.textContent = "";
  // The address names the open book, so a link to /bookshelf.html#<slug> opens that book.
  history.replaceState(null, "", current ? `#${current.book.slug}` : location.pathname);
  if (!current) return;
  loadCover(current);
  const { book } = current;
  current.classList.add("open");
  current.querySelector("button").setAttribute("aria-expanded", "true");
  caption.innerHTML = `<span class="me">${esc(book.title)}</span> <span class="muted">${esc(book.author)}, ${book.year}${book.reading ? " · Currently reading" : ""}</span>${book.note ? `<span class="shelf-note">${esc(book.note)}</span>` : ""}${book.post ? `<a class="shelf-more" href="/blog/${book.post}.html">Full note <span aria-hidden="true">→</span></a>` : ""}`;
}

const linked = items.find((it) => it.book?.slug === decodeURIComponent(location.hash.slice(1)));
if (linked) {
  select(linked);
  linked.scrollIntoView({ block: "center" });
}

root.addEventListener("click", (e) => {
  const li = e.target.closest(".book");
  if (li) select(li);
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
  if (e.key === "Escape" && current) select(current);
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const from = current ?? document.activeElement?.closest?.(".book");
  if (!from) return;
  const next = books[books.indexOf(from) + (e.key === "ArrowRight" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  select(next);
  next.querySelector("button").focus();
});
