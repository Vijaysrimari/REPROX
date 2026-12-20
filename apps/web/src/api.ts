import type { ReproBundle, Status } from "@reprobox/shared";

export interface BundleSummaryRow {
  id: string;
  title: string;
  url: string;
  createdAt: number;
  expiresAt: number;
  redactionCount: number;
  stepsOriginal: number;
  stepsPruned: number | null;
  baselineRunId: string | null;
  baselineStatus: string | null;
  baselineVerdict: Status | null;
}

export interface RunListRow {
  id: string;
  mode: string;
  targetUrl: string | null;
  status: string;
  verdict: Status | null;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
}

export type AiSummaryData = import("@reprobox/shared").AiSummary;

export interface BundleDetailResponse extends BundleSummaryRow {
  geminiEnabled: boolean;
  summary: AiSummaryData | null;
  bundle: ReproBundle;
  runs: RunListRow[];
  readOnly?: boolean;
}

export interface PerRunItem {
  hit: boolean;
  partial: boolean;
  blank: boolean;
  issue?: string;
  outcome: string;
  oracleParts: { signature: boolean; dom: boolean; requests: boolean };
  stepsCompleted: number;
  failedStepId?: string;
  locatorTiersUsed: Record<string, { strategy: string; [k: string]: unknown }>;
  consoleErrors: string[];
  failedRequests: { method: string; path: string; status: number }[];
  unmatchedRequests: string[];
  durationMs: number;
  warnings: string[];
  artifacts: string[];
  failureScreenshot?: string;
}

export interface ArtifactItem {
  id: string;
  kind: string;
  name: string;
  bytes: number;
  url: string;
}

export interface RunDetailResponse {
  id: string;
  bundleId: string;
  mode: string;
  targetUrl: string | null;
  status: string;
  verdict: Status | null;
  bundleHash: string | null;
  perRun: PerRunItem[];
  pruneReport?: {
    before: number;
    after: number;
    replays: number;
    durationMs: number;
  } | null;
  warnings: string[];
  artifacts: ArtifactItem[];
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
}

export interface UploadResponse {
  id: string;
  shareToken: string;
  deleteToken: string;
  baselineRunId: string;
  dashboardUrl: string;
  shareUrl: string;
}

const RECENT_KEY = "reprobox.recentBundles";
const TOKENS_KEY = "reprobox.bundleTokens";

export function getRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === "string").slice(0, 25)
      : [];
  } catch {
    return [];
  }
}

export function saveRecentBundle(
  id: string,
  tokens?: { shareToken?: string; deleteToken?: string },
): void {
  try {
    const prev = getRecentIds().filter((item) => item !== id);
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([id, ...prev].slice(0, 25)),
    );
    if (tokens) {
      const map = JSON.parse(
        localStorage.getItem(TOKENS_KEY) ?? "{}",
      ) as Record<string, { shareToken?: string; deleteToken?: string }>;
      map[id] = { ...map[id], ...tokens };
      localStorage.setItem(TOKENS_KEY, JSON.stringify(map));
    }
  } catch {
    /* Storage optional */
  }
}

export function getStoredTokens(id: string): {
  shareToken?: string;
  deleteToken?: string;
} {
  try {
    const map = JSON.parse(localStorage.getItem(TOKENS_KEY) ?? "{}") as Record<
      string,
      { shareToken?: string; deleteToken?: string }
    >;
    return map[id] ?? {};
  } catch {
    return {};
  }
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) message = err.error;
    } catch {
      /* Ignore parse errors */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function managementHeaders(id: string): Record<string, string> {
  const token =
    getStoredTokens(id).deleteToken ??
    window.prompt("Enter the management (delete) token from your upload");
  if (!token) throw new Error("Management token required");
  return { "x-delete-token": token };
}

export class AnalysisError extends Error {
  constructor(
    message: string,
    readonly needsToken = false,
  ) {
    super(message);
  }
}

const analysisIssues = new Map([
  [
    "quota",
    "Gemini reached its quota or rate limit. Check usage in Google AI Studio before retrying.",
  ],
  [
    "model",
    "Gemini could not find the configured model. Check GEMINI_MODEL on the server and restart it.",
  ],
  [
    "access",
    "Google rejected the server credential or project permissions. Check GEMINI_API_KEY and Gemini API access.",
  ],
  [
    "request",
    "Gemini rejected the request format. Check whether the configured model supports structured output.",
  ],
  [
    "timeout",
    "Gemini took longer than the 10-second limit. Try again in a moment.",
  ],
  ["invalid", "Gemini returned an incomplete or invalid report. Try again."],
  [
    "blocked",
    "Gemini declined this request. Review the evidence before trying another recording.",
  ],
  ["unavailable", "Gemini is temporarily unavailable. Try again later."],
  [
    "connection",
    "The dashboard server could not reach Gemini. Check its network connection and retry.",
  ],
  [
    "disabled",
    "AI is disabled on this server. Configure GEMINI_API_KEY and restart the dashboard.",
  ],
]);

async function generateSummary(id: string, token: string) {
  const res = await fetch(`/api/bundles/${id}/summary`, {
    method: "POST",
    headers: { "x-delete-token": token },
  });
  if (res.status === 403)
    throw new AnalysisError(
      "The management token was rejected. Enter the token from this recording’s upload receipt.",
      true,
    );
  if (res.status === 429)
    throw new AnalysisError(
      "The dashboard request limit was reached. Wait before retrying.",
    );
  if (res.status === 404)
    throw new AnalysisError(
      "This recording is missing or expired. Upload the .repro file again.",
    );
  if (!res.ok)
    throw new AnalysisError(
      `Dashboard request failed (HTTP ${res.status}). Try again later.`,
    );
  const result = (await res.json()) as {
    summary: AiSummaryData | null;
    reason?: string;
  };
  if (!result.summary)
    throw new AnalysisError(
      analysisIssues.get(result.reason ?? "") ??
        "The dashboard returned no analysis. Retry or check the server logs.",
    );
  return result.summary;
}

export const api = {
  listBundles: (ids: string[]) =>
    jsonFetch<BundleSummaryRow[]>("/api/bundles", {
      headers: { "x-reprobox-recent": ids.join(",") },
    }),
  getBundle: (id: string) =>
    jsonFetch<BundleDetailResponse>(`/api/bundles/${id}`),
  getSharedBundle: (token: string) =>
    jsonFetch<BundleDetailResponse>(`/api/share/${token}`),
  uploadBundle: (rawJson: string) =>
    jsonFetch<UploadResponse>("/api/bundles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawJson,
    }),
  deleteBundle: (id: string, deleteToken: string) =>
    jsonFetch<{ deleted: boolean }>(`/api/bundles/${id}`, {
      method: "DELETE",
      headers: { "x-delete-token": deleteToken },
    }),
  startRun: (
    id: string,
    body: {
      mode: "reproduce" | "verify-stubbed" | "verify-live";
      targetUrl?: string;
      runs?: number;
    },
  ) =>
    jsonFetch<{ runId: string }>(`/api/bundles/${id}/runs`, {
      method: "POST",
      headers: { ...managementHeaders(id), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  startPrune: (id: string) =>
    jsonFetch<{ runId: string }>(`/api/bundles/${id}/prune`, {
      method: "POST",
      headers: managementHeaders(id),
    }),
  getRun: (runId: string) => jsonFetch<RunDetailResponse>(`/api/runs/${runId}`),
  getSpecPreview: (id: string, shareToken?: string) =>
    jsonFetch<{ files: Record<string, string> }>(
      shareToken
        ? `/api/share/${shareToken}/spec/preview`
        : `/api/bundles/${id}/spec/preview`,
    ),
  generateSummary,
};
