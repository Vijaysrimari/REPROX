import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: "src/start.ts",
    target: "node22",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      external: [
        /^node:/,
        "@fastify/cors",
        "@fastify/rate-limit",
        "@fastify/static",
        "@google/genai",
        "@noble/hashes",
        /^@noble\/hashes\//,
        "@playwright/test",
        "better-sqlite3",
        "drizzle-orm",
        /^drizzle-orm\//,
        "fastify",
        "fastify-type-provider-zod",
        "fflate",
        "p-queue",
        "pino",
        "pixelmatch",
        "playwright",
        "pngjs",
        "zod",
      ],
      output: {
        entryFileNames: "index.js",
      },
    },
  },
});
