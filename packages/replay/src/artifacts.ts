import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

export async function compareScreens(
  before: string,
  after: string,
  dir: string,
): Promise<string[]> {
  const previous = PNG.sync.read(await readFile(before));
  const current = PNG.sync.read(await readFile(after));
  if (previous.width !== current.width || previous.height !== current.height) {
    throw new Error("Screenshot dimensions changed");
  }
  const diff = new PNG({ width: previous.width, height: previous.height });
  pixelmatch(
    previous.data,
    current.data,
    diff.data,
    diff.width,
    diff.height,
    { threshold: 0.1 },
  );
  const files = ["before.png", "after.png", "diff.png"].map((name) =>
    join(dir, name),
  );
  await Promise.all([
    copyFile(before, files[0]),
    copyFile(after, files[1]),
    writeFile(files[2], PNG.sync.write(diff)),
  ]);
  return files;
}
