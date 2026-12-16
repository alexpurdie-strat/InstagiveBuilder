/* The browser version, before the first screen: start the service worker that serves campaign files out of
   browser storage (public/sw.js) and wait until it is answering for this page, so the first picture loads. */
import { keepStorage } from "./vfs.ts";

const BASE = import.meta.env.BASE_URL;
const RELOADED = "ig-files-reload";
/* App.tsx reads this to say so when files can't be shown */
const off = () => { document.documentElement.dataset.igFiles = "off"; };

export async function ready(): Promise<void> {
  keepStorage();
  if (!("serviceWorker" in navigator) || !("indexedDB" in window)) return off();
  try {
    const reg = await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE });
    const live = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 8000))]);
    if (!navigator.serviceWorker.controller) {
      /* a first visit, or a forced reload: ask the worker to take this page */
      const took = new Promise<void>((r) => navigator.serviceWorker.addEventListener("controllerchange", () => r(), { once: true }));
      (live?.active || reg.active)?.postMessage({ type: "claim" });
      await Promise.race([took, new Promise((r) => setTimeout(r, 3000))]);
    }
    if (navigator.serviceWorker.controller) { sessionStorage.removeItem(RELOADED); return; }
    if (!sessionStorage.getItem(RELOADED)) {
      sessionStorage.setItem(RELOADED, "1");
      location.reload();
      await new Promise(() => {});
    }
    off();
  } catch (e) {
    console.warn(`[instagive] service worker: ${(e as Error).message}`);
    off();
  }
}
