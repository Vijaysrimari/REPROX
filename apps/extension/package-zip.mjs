import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { zipSync } from "fflate";

async function collect(dir, root, files) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collect(abs, root, files);
    } else {
      const rel = relative(root, abs).replace(/\\/g, "/");
      files[rel] = new Uint8Array(await readFile(abs));
    }
  }
}

const files = {};
await collect("dist", "dist", files);
await writeFile("reprobox-extension.zip", zipSync(files));
globalThis.console.log(
  "Packaged reprobox-extension.zip (" + Object.keys(files).length + " files)",
);
