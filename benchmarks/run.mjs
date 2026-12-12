import { spawn } from "node:child_process";
import process from "node:process";

const child = spawn(
  process.platform === "win32" ? "pnpm.cmd" : "pnpm",
  ["exec", "tsx", "benchmarks/bench.ts"],
  {
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);

child.on("close", (code) => {
  process.exit(code ?? 1);
});
