/* Instagive in the browser: serves a campaign's files, its preview page and its export out of browser storage
   (the IndexedDB database "instagive", written by the builder: see src/web/vfs.ts) at ordinary addresses, so
   pictures, videos and the preview frame load the way they do from the local server. Everything else goes to the
   network untouched. Nothing is cached here and nothing leaves the browser.

     <site>/files/<slug>/<path>         projects/<slug>/<path>
     <site>/client-files/<slug>/<path>  clients/<slug>/<path>
     <site>/preview/<slug>              projects/<slug>/.preview.html
     <site>/exports/<slug>/<path>       exports/<slug>/site/<path>  (index.html for a folder; the zip beside it) */
const SCOPE = new URL(self.registration.scope).pathname;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => { if (e.data && e.data.type === "claim") e.waitUntil(self.clients.claim()); });

let opening = null;
function db() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const r = indexedDB.open("instagive", 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("files")) r.result.createObjectStore("files"); };
      r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; resolve(r.result); };
      r.onerror = () => { opening = null; reject(r.error); };
      r.onblocked = () => { opening = null; reject(new Error("blocked")); };
    });
  }
  return opening;
}
async function read(path) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = d.transaction("files", "readonly").objectStore("files").get(path);
    r.onsuccess = () => resolve(r.result || null);
    r.onerror = () => reject(r.error);
  });
}

/* The stored path an address stands for: null when it isn't one of ours, "" when it needs a trailing slash */
function target(pathname) {
  if (!pathname.startsWith(SCOPE)) return null;
  let rest;
  try { rest = decodeURIComponent(pathname.slice(SCOPE.length)); } catch { return null; }
  const m = /^(files|client-files|exports|preview)\/([a-z0-9][a-z0-9-]{0,63})(?:\/(.*))?$/.exec(rest);
  if (!m) return null;
  const kind = m[1], slug = m[2], tail = m[3];
  if (tail && tail.split("/").some((s) => s === ".." || s === ".")) return null;
  if (kind === "preview") return tail ? null : `projects/${slug}/.preview.html`;
  if (kind === "files") return tail ? `projects/${slug}/${tail}` : null;
  if (kind === "client-files") return tail ? `clients/${slug}/${tail}` : null;
  if (tail === undefined) return "";
  if (/^[^/]+\.zip$/.test(tail)) return `exports/${slug}/${tail}`;
  return `exports/${slug}/site/${tail === "" || tail.endsWith("/") ? tail + "index.html" : tail}`;
}

const plain = (status, text) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

async function serve(request, path) {
  let entry;
  try { entry = await read(path); } catch { return plain(503, "The browser's storage didn't answer. Reload the page."); }
  if (!entry || !entry.blob) return plain(404, "Not found");
  const blob = entry.blob, size = blob.size;
  const headers = { "content-type": entry.type || blob.type || "application/octet-stream", "accept-ranges": "bytes", "cache-control": "no-store" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  if (range && (range[1] || range[2])) {
    let start, end;
    if (range[1] === "") { start = Math.max(0, size - Number(range[2])); end = size - 1; }
    else { start = Number(range[1]); end = range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1); }
    if (!size || start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    return new Response(blob.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(request.method === "HEAD" ? null : blob, { status: 200, headers: { ...headers, "content-length": String(size) } });
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" && req.method !== "HEAD") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = target(url.pathname);
  if (path === null) return;
  e.respondWith(path === "" ? Response.redirect(url.pathname + "/" + url.search, 302) : serve(req, path));
});
