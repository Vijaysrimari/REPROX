import type { Status } from "../../shared/src/index.js";
import type { Mode, Observation } from "./types.js";

export function classify(mode: Mode, runs: Observation[]): Status {
  if (!runs.length) return "INFRA_ERROR";
  for (const issue of [
    "INFRA_ERROR",
    "AUTH_REQUIRED",
    "UNSUPPORTED_FRAME",
    "LOCATOR_DRIFT",
  ] as const) {
    if (runs.some((r) => r.issue === issue)) return issue;
  }
  const hits = runs.filter((r) => r.hit).length;
  if (mode === "reproduce") {
    return hits === runs.length
      ? "REPRODUCED"
      : hits > 0
        ? "FLAKY"
        : "NOT_REPRODUCED";
  }
  return runs.length >= 3 && runs.every((r) => !r.hit && !r.partial && !r.blank)
    ? "VERIFIED_FIXED"
    : "PARTIAL_FIX";
}
