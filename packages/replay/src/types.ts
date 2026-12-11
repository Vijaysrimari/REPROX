import type { ReproBundle } from "../../shared/src/index.js";
import type { Status } from "../../shared/src/status.js";
import type { Browser } from "playwright";

export type Mode = "reproduce" | "verify-stubbed" | "verify-live";
export type Issue =
  | "INFRA_ERROR"
  | "LOCATOR_DRIFT"
  | "AUTH_REQUIRED"
  | "UNSUPPORTED_FRAME";

export interface Observation {
  hit: boolean;
  partial: boolean;
  blank: boolean;
  issue?: Issue;
}

export type Action = ReproBundle["actions"][number];
export type Tier = Action["locators"][number];

export interface PerRun extends Observation {
  outcome: string;
  oracleParts: { signature: boolean; dom: boolean; requests: boolean };
  stepsCompleted: number;
  failedStepId?: string;
  locatorTiersUsed: Record<string, Tier>;
  consoleErrors: string[];
  failedRequests: ReproBundle["failureOracle"]["failedRequests"];
  unmatchedRequests: string[];
  durationMs: number;
  warnings: string[];
  artifacts: string[];
  consumed: { key: string; index: number }[];
  failureScreenshot?: string;
}

export interface RunResult {
  status: Status;
  bundleHash: string;
  perRun: PerRun[];
  warnings: string[];
  artifacts: string[];
}

export interface Options {
  mode: Mode;
  targetUrl?: string;
  runs?: number;
  headless?: boolean;
  storageState?: string;
  artifactsDir?: string;
  timeouts?: { action?: number; navigation?: number };
  baseline?: RunResult;
  clock?: boolean;
  preserveTiming?: boolean;
  stubPrefixes?: string[];
  browser?: Browser;
  onProgress?: (step: number, total: number) => void;
  guardUrl?: (url: string) => Promise<void>;
}
