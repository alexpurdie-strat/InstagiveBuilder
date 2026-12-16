import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { WEB } from "./api.ts";
import "./styles.css";

/* A tab opened before the builder was last published still asks for that build's files, and the publish took
   them away. So does a page reopened within ten minutes of a publish: GitHub Pages lets a browser keep the old
   page that long. The first time a part of the builder fails to load, fetch the page again at an address no cache
   has seen (?v=...), once; App says so afterwards. A second failure within a minute means the file is really
   missing, so the error is left to show. */
const here = new URL(location.href);
if (here.searchParams.has("v")) { here.searchParams.delete("v"); history.replaceState(null, "", here); } // tidy up after such a reload
addEventListener("vite:preloadError", () => {
  try {
    if (Date.now() - Number(sessionStorage.getItem("ig-reloaded-at") || 0) < 60_000) return;
    sessionStorage.setItem("ig-reloaded-at", String(Date.now()));
    sessionStorage.setItem("ig-updated", "1");
  } catch { return; } // no session storage: nothing to stop a reload loop with, so don't start one
  const fresh = new URL(location.href);
  fresh.searchParams.set("v", String(Date.now()));
  location.replace(fresh);
});

const start = () => createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
/* On GitHub Pages a campaign's files come out of browser storage through a service worker: wait for it first. */
if (WEB) import("./web/boot.ts").then((m) => m.ready()).then(start, start);
else start();
