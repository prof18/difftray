import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  base: "./",
  build: {
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    outDir: "dist",
    sourcemap: false
  },
  plugins: [react(), viteSingleFile()],
  resolve: {
    alias: [
      {
        find: /^@difftray\/rendered-view$/,
        replacement: fileURLToPath(
          new URL("../rendered-view/src/index.ts", import.meta.url)
        )
      },
      {
        find: /^@difftray\/rendered-view\/rendered-view\.css$/,
        replacement: fileURLToPath(
          new URL("../rendered-view/src/rendered-view.css", import.meta.url)
        )
      }
    ]
  },
  server: {
    host: "127.0.0.1",
    port: 5184,
    strictPort: true
  },
  worker: {
    format: "es"
  }
});
