import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    emptyOutDir: true,
    outDir: "dist/renderer",
    sourcemap: false
  },
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: /^@difftray\/rendered-view$/,
        replacement: fileURLToPath(
          new URL("../../packages/rendered-view/src/index.ts", import.meta.url)
        )
      },
      {
        find: /^@difftray\/rendered-view\/rendered-view\.css$/,
        replacement: fileURLToPath(
          new URL("../../packages/rendered-view/src/rendered-view.css", import.meta.url)
        )
      }
    ]
  },
  root: ".",
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true
  },
  worker: {
    format: "es"
  }
});
