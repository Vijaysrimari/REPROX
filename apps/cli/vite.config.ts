import { defineConfig } from "vite";
import { chmod } from "node:fs/promises";

export default defineConfig({
  build: {
    ssr: "src/index.ts",
    target: "node22",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      external: [
        /^node:/,
        "commander",
        "playwright",
        "@playwright/test",
        "pixelmatch",
        "pngjs",
        "zod",
        /^@noble\/hashes/,
      ],
      output: {
        entryFileNames: "index.js",
        banner: "#!/usr/bin/env node",
      },
    },
  },
  plugins: [
    {
      name: "executable-bin",
      async closeBundle() {
        await chmod("dist/index.js", 0o755).catch(() => {});
      },
    },
  ],
});
