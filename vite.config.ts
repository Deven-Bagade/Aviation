import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" lets the built app load from file:// inside Electron.
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { host: "127.0.0.1", port: 5173 },
  build: { chunkSizeWarningLimit: 6000 }
});
