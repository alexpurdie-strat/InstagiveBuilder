import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { WEB } from "./api.ts";
import "./styles.css";

const start = () => createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
/* On GitHub Pages a campaign's files come out of browser storage through a service worker: wait for it first. */
if (WEB) import("./web/boot.ts").then((m) => m.ready()).then(start, start);
else start();
