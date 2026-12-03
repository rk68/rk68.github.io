// Checks every outside link on the site and lists the dead ones. It needs the network, so it is not
// part of the build. Run now and then:
//   node scripts/check-links.mjs
// Exits 1 when a link is broken. Some sites refuse scripts (X, LinkedIn), so those answers are listed
// as refused, not broken.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REFUSED = new Set([401, 403, 429, 999]);
const TIMEOUT = 15_000; // ms per request
const PARALLEL = 6;

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".") || ["media", "fonts", "scripts", "node_modules"].includes(e.name)) return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? walk(path) : path.endsWith(".html") ? [path] : [];
  });
}

// Each outside link, with the pages that use it.
const links = new Map();
for (const file of walk(ROOT)) {
  for (const [, url] of readFileSync(file, "utf8").matchAll(/(?:href|src)="(https?:\/\/[^"]+)"/g)) {
    const link = url.replace(/&amp;/g, "&");
    links.set(link, [...(links.get(link) ?? []), relative(ROOT, file)]);
  }
}

// HEAD first, because it is cheap. Some servers reject HEAD, so anything but success retries with GET.
async function status(url) {
  for (const method of ["HEAD", "GET"]) {
    try {
      const res = await fetch(url, { method, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT), headers: { "user-agent": "Mozilla/5.0 (link checker)" } });
      if (res.ok || method === "GET") return res.status;
    } catch (err) {
      if (method === "GET") return err.name === "TimeoutError" ? "timeout" : err.cause?.code ?? err.message;
    }
  }
}

const queue = [...links.keys()];
const results = [];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (queue.length) {
    const url = queue.shift();
    results.push({ url, status: await status(url) });
  }
}));

const broken = results.filter((r) => typeof r.status !== "number" || (r.status >= 400 && !REFUSED.has(r.status)));
const refused = results.filter((r) => REFUSED.has(r.status));
for (const r of refused) console.log(`refused ${r.status}  ${r.url}`);
for (const r of broken) console.log(`broken  ${r.status}  ${r.url}\n        on ${links.get(r.url).join(", ")}`);
console.log(`${results.length} links: ${results.length - broken.length - refused.length} ok, ${refused.length} refused, ${broken.length} broken`);
if (broken.length) process.exit(1);
