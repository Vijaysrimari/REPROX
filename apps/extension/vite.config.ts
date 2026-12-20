import { defineConfig, build } from "vite";
import { resolve } from "node:path";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
export default defineConfig({
  build: {
    target: "chrome111",
    rollupOptions: {
      input: {
        popup: resolve("popup.html"),
        options: resolve("options.html"),
        devtools: resolve("devtools.html"),
        panel: resolve("panel.html"),
        background: resolve("src/background.ts"),
      },
      output: { entryFileNames: "[name].js" },
    },
  },
  plugins: [
    {
      name: "extension-scripts",
      async closeBundle() {
        for (const name of ["main-world", "content"])
          await build({
            configFile: false,
            build: {
              target: "chrome111",
              emptyOutDir: false,
              lib: {
                entry: resolve("src/" + name + ".ts"),
                name: "ReproBox",
                formats: ["iife"],
                fileName: () => name + ".js",
              },
            },
          });
        await copyFile("manifest.json", "dist/manifest.json");
        await mkdir("dist/icons", { recursive: true });
        for (const size of [16, 48, 128])
          await copyFile(
            "icons/icon-" + size + ".png",
            "dist/icons/icon-" + size + ".png",
          );
        await writeFile(
          "dist/defaults.json",
          JSON.stringify(
            {
              server:
                process.env.REPROBOX_DEFAULT_SERVER ?? "http://localhost:8787",
            },
            null,
            2,
          ) + "\n",
        );
        for (const font of ["archivo", "inter"])
          await copyFile(
            "node_modules/@fontsource-variable/" + font + "/LICENSE",
            "dist/" + font + "-LICENSE.txt",
          );
      },
    },
  ],
});
