/* The browser version's disk: one IndexedDB store of files, keyed by path. The layout is the server's, so the two
   versions read alike:

     projects/<slug>/project.json  assets.json  export.json  assets/…  qr/…  uploads/…
     exports/<slug>/site/…         exports/<slug>/<zip>
     clients/<slug>/client.json    assets/…

   The service worker (sw.js) reads the same store to serve these files at ordinary addresses. */
import { mimeOf } from "../../shared/files.ts";

const DB = "instagive", STORE = "files";
export interface Entry { blob: Blob; type: string; at: number }

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; resolve(r.result); };
    r.onerror = () => { opening = null; reject(r.error || new Error("This browser won’t open its storage.")); };
    r.onblocked = () => { opening = null; reject(new Error("Storage is busy in another tab. Close the other Instagive tabs and try again.")); };
  });
  return opening;
}

const wrap = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const finish = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = tx.onerror = () => reject(storageError(tx.error));
});
function storageError(e: unknown): Error {
  const name = (e as DOMException | null)?.name;
  if (name === "QuotaExceededError") return new Error("This browser is out of room for Instagive. Delete a campaign you no longer need, or free some disk space.");
  return e instanceof Error ? e : new Error("The browser couldn’t save the file.");
}
const under = (prefix: string) => IDBKeyRange.bound(prefix + "/", prefix + "/￿");

async function store(mode: IDBTransactionMode) {
  const tx = (await open()).transaction(STORE, mode);
  return { tx, os: tx.objectStore(STORE) };
}

export const vfs = {
  async get(path: string): Promise<Entry | null> {
    const { os } = await store("readonly");
    return (await wrap(os.get(path) as IDBRequest<Entry | undefined>)) ?? null;
  },
  async blob(path: string): Promise<Blob | null> { return (await vfs.get(path))?.blob ?? null; },
  async text(path: string): Promise<string | null> { const b = await vfs.blob(path); return b ? b.text() : null; },
  async json<T>(path: string, fallback: T): Promise<T> {
    const t = await vfs.text(path);
    if (t === null) return fallback;
    try { return JSON.parse(t) as T; } catch { return fallback; }
  },
  async has(path: string): Promise<boolean> {
    const { os } = await store("readonly");
    return (await wrap(os.count(path))) > 0;
  },
  async put(path: string, data: Blob | string | ArrayBuffer | Uint8Array, type?: string): Promise<void> {
    const mime = type || mimeOf(path);
    const blob = data instanceof Blob ? (data.type === mime ? data : data.slice(0, data.size, mime)) : new Blob([data as BlobPart], { type: mime });
    const { tx, os } = await store("readwrite");
    os.put({ blob, type: mime, at: Date.now() } satisfies Entry, path);
    await finish(tx);
  },
  putJson(path: string, data: unknown): Promise<void> { return vfs.put(path, JSON.stringify(data, null, 2) + "\n", "application/json; charset=utf-8"); },

  /* every file under a folder, as full paths */
  async list(prefix: string): Promise<string[]> {
    const { os } = await store("readonly");
    return (await wrap(os.getAllKeys(under(prefix)))) as string[];
  },
  /* the folders directly inside a folder */
  async dirs(prefix: string): Promise<string[]> {
    const out = new Set<string>();
    for (const k of await vfs.list(prefix)) {
      const rest = k.slice(prefix.length + 1), i = rest.indexOf("/");
      if (i > 0) out.add(rest.slice(0, i));
    }
    return [...out];
  },
  /* a file, or a folder and everything in it */
  async remove(path: string): Promise<void> {
    const { tx, os } = await store("readwrite");
    os.delete(path);
    os.delete(under(path));
    await finish(tx);
  },
  async copy(from: string, to: string): Promise<void> {
    const keys = [...(await vfs.has(from) ? [from] : []), ...await vfs.list(from)];
    for (const k of keys) {
      const e = await vfs.get(k);
      if (!e) continue;
      const { tx, os } = await store("readwrite");
      os.put(e, to + k.slice(from.length));
      await finish(tx);
    }
  },
  async size(prefix: string): Promise<{ files: number; bytes: number }> {
    let files = 0, bytes = 0;
    for (const k of await vfs.list(prefix)) { const e = await vfs.get(k); if (e) { files++; bytes += e.blob.size; } }
    return { files, bytes };
  },
};

/* Ask the browser to keep this site's storage when the disk runs low. It may say no; nothing depends on it. */
export function keepStorage() {
  try { void navigator.storage?.persist?.(); } catch { /* not offered here */ }
}
