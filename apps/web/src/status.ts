import type { Status } from "@reprobox/shared";

export interface StatusInfo {
  label: string;
  tone: "green" | "red" | "amber" | "slate";
  explanation: string;
  nextAction: string;
}

export const STATUS_COPY: Record<Status, StatusInfo> = {
  REPRODUCED: {
    label: "Reproduced (3/3)",
    tone: "red",
    explanation:
      "The recorded failure reproduced deterministically across all 3 isolated runs.",
    nextAction:
      "Prune unnecessary steps, export repro.spec.ts, or verify a patched URL.",
  },
  FLAKY: {
    label: "Flaky",
    tone: "amber",
    explanation:
      "The failure appeared in some runs but not all 3 runs under identical conditions.",
    nextAction:
      "Inspect network warnings and timing, or re-run with preserved latencies.",
  },
  NOT_REPRODUCED: {
    label: "Not Reproduced",
    tone: "slate",
    explanation:
      "All steps executed cleanly without triggering the recorded error or DOM assertion.",
    nextAction:
      "Check unmatched requests, asset drift, or re-record starting from reload.",
  },
  VERIFIED_FIXED: {
    label: "Verified Fixed",
    tone: "green",
    explanation:
      "After a confirmed REPRODUCED baseline, the patched target reached the failure point 3/3 times with zero oracle hits and a non-blank page.",
    nextAction:
      "Export repro.spec.ts and commit it as a regression test in CI.",
  },
  PARTIAL_FIX: {
    label: "Partial Fix",
    tone: "amber",
    explanation:
      "Some failure symptoms disappeared, but part of the oracle still fired or the page went blank.",
    nextAction:
      "Review per-run errors, failed requests, and the before/after screenshot diff.",
  },
  LOCATOR_DRIFT: {
    label: "Locator Drift",
    tone: "amber",
    explanation:
      "An expected UI element could not be uniquely located within the action timeout.",
    nextAction:
      "Compare the unresolved step screenshot and update selectors or add data-testid.",
  },
  AUTH_REQUIRED: {
    label: "Auth Required",
    tone: "amber",
    explanation:
      "Replay hit a login wall (redirect to /login, password prompt, or 401 document).",
    nextAction:
      "Use the CLI with --storage-state <file> to supply an authenticated session.",
  },
  UNSUPPORTED_FRAME: {
    label: "Unsupported Frame",
    tone: "slate",
    explanation:
      "An action occurred inside a cross-origin iframe or closed shadow root unsupported in v1.",
    nextAction:
      "Re-record interactions outside cross-origin frames or test directly inside the frame origin.",
  },
  INFRA_ERROR: {
    label: "Infra Error",
    tone: "red",
    explanation:
      "Replay failed due to a timeout, unreachable target, SSRF block, or browser crash.",
    nextAction:
      "Check target URL reachability; for localhost targets, run verification via the CLI.",
  },
};

export function toneClasses(tone: StatusInfo["tone"]): string {
  switch (tone) {
    case "green":
      return "bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700";
    case "red":
      return "bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-700";
    case "amber":
      return "bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700";
    case "slate":
      return "bg-slate-200 text-slate-900 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700";
  }
}
