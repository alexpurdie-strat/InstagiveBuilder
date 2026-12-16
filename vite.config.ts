import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { instagiveServer } from "./server/plugin.ts";

// The builder UI is a Vite + React app. The same dev server mounts the Instagive API
// (projects, uploads, the ffmpeg/poppler asset pipeline, QR, preview rendering and export).
export default defineConfig({
  plugins: [react(), instagiveServer()],
  server: { port: 5280, strictPort: false },
});
