import { spawn } from "node:child_process";
import process from "node:process";

const child = spawn(
  process.execPath,
  ["--import", "tsx", "benchmarks/bench.ts", ...process.argv.slice(2)],
  {
    stdio: "inherit",
  },
);

child.on("close", (code) => {
  process.exit(code ?? 1);
});
