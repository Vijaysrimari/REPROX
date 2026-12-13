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

export interface AiSummaryData {
  rootCauseHypothesis: string;
  evidence: string[];
  suggestedChecks: string[];
}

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
  pruneReport?: { before: number; after: number; replays: number; durationMs: number } | null;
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
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string").slice(0, 25) : [];
  } catch {
    return [];
  }
}

export function saveRecentBundle(id: string, tokens?: { shareToken?: string; deleteToken?: string }): void {
  try {
    const prev = getRecentIds().filter((item) => item !== id);
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...prev].slice(0, 25)));
    if (tokens) {
      const map = JSON.parse(localStorage.getItem(TOKENS_KEY) ?? "{}") as Record<
        string,
        { shareToken?: string; deleteToken?: string }
      >;
      map[id] = { ...map[id], ...tokens };
      localStorage.setItem(TOKENS_KEY, JSON.stringify(map));
    }
  } catch {
    /* Storage optional */
  }
}

export function getStoredTokens(id: string): { shareToken?: string; deleteToken?: string } {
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
  const token = getStoredTokens(id).deleteToken ?? window.prompt("Enter the management (delete) token from your upload");
  if (!token) throw new Error("Management token required");
  return { "x-delete-token": token };
}

export const api = {
  listBundles: (ids: string[]) => jsonFetch<BundleSummaryRow[]>("/api/bundles", {headers: {"x-reprobox-recent": ids.join(",")}}),
  getBundle: (id: string) => jsonFetch<BundleDetailResponse>(`/api/bundles/${id}`),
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
      method: "POST", headers: managementHeaders(id),
    }),
  getRun: (runId: string) => jsonFetch<RunDetailResponse>(`/api/runs/${runId}`),
  getSpecPreview: (id: string, shareToken?: string) =>
    jsonFetch<{ files: Record<string, string> }>(
      shareToken
        ? `/api/share/${shareToken}/spec/preview`
        : `/api/bundles/${id}/spec/preview`,
    ),
  generateSummary: (id: string) =>
    jsonFetch<{ available: boolean; cached: boolean; summary: AiSummaryData | null }>(
      `/api/bundles/${id}/summary`,
      { method: "POST", headers: managementHeaders(id) },
    ),
};
