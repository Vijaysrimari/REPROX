import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Play,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api, getStoredTokens, type BundleDetailResponse } from "../api.js";
import { CodeBlock } from "./CodeBlock.js";
import { StatusBadge } from "./StatusBadge.js";

type TabId = "timeline" | "network" | "console" | "spec" | "history";
const TABS: { id: TabId; label: string }[] = [
  { id: "timeline", label: "Timeline" },
  { id: "network", label: "Network" },
  { id: "console", label: "Console" },
  { id: "spec", label: "Spec" },
  { id: "history", label: "History" },
];

export function BundleView({
  detail,
  shareToken,
}: {
  detail: BundleDetailResponse;
  shareToken?: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const readOnly = Boolean(detail.readOnly || shareToken);
  const [tab, setTab] = useState<TabId>("timeline");
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [targetUrl, setTargetUrl] = useState(() => detail.url);
  const [verifyMode, setVerifyMode] = useState<"verify-stubbed" | "verify-live">(
    "verify-stubbed",
  );
  const [specFile, setSpecFile] = useState("repro.spec.ts");
  const [copiedCli, setCopiedCli] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const stepRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const baselineRunQuery = useQuery({
    queryKey: ["run", detail.baselineRunId],
    queryFn: () => api.getRun(detail.baselineRunId!),
    enabled: Boolean(detail.baselineRunId),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return status === "queued" || status === "running" ? 1500 : false;
    },
  });

  const specQuery = useQuery({
    queryKey: ["spec-preview", detail.id, shareToken ?? ""],
    queryFn: () => api.getSpecPreview(detail.id, shareToken),
    enabled: tab === "spec",
  });

  const verifyMutation = useMutation({
    mutationFn: () =>
      api.startRun(detail.id, { mode: verifyMode, targetUrl, runs: 3 }),
    onSuccess: (res) => {
      setErrorMsg(null);
      navigate(`/r/${res.runId}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    },
  });

  const pruneMutation = useMutation({
    mutationFn: () => api.startPrune(detail.id),
    onSuccess: (res) => {
      setErrorMsg(null);
      navigate(`/r/${res.runId}`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    },
  });

  const summaryMutation = useMutation({
    mutationFn: () => api.generateSummary(detail.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["bundle", detail.id] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const stored = getStoredTokens(detail.id).deleteToken;
      const token =
        stored ?? window.prompt("Enter the delete token shown on upload:") ?? "";
      if (!token) throw new Error("Delete token is required");
      return api.deleteBundle(detail.id, token);
    },
    onSuccess: () => {
      navigate("/");
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    },
  });

  const actions = detail.bundle.actions;
  const activeStep = actions[activeStepIdx] ?? actions[0];

  useEffect(() => {
    stepRefs.current[activeStepIdx]?.scrollIntoView({ block: "nearest" });
  }, [activeStepIdx]);

  const baselineData = baselineRunQuery.data;
  const stepScreenshot = useMemo(() => {
    if (!baselineData) return undefined;
    const expected = `run-1/step-${activeStepIdx + 1}.jpg`;
    return (
      baselineData.artifacts.find((a) => a.name === expected) ??
      baselineData.artifacts.find((a) => a.kind === "failure-screenshot")
    );
  }, [baselineData, activeStepIdx]);

  const traceArtifact = baselineData?.artifacts.find((a) => a.kind === "trace");

  const stepStubs = useMemo(() => {
    if (!activeStep) return [];
    const matching = detail.bundle.networkStubs.filter((stub) =>
      stub.sequence.some((entry) => entry.triggeredBy === activeStep.id),
    );
    return matching;
  }, [detail.bundle.networkStubs, activeStep]);

  const stepErrorMatch =
    activeStep &&
    detail.bundle.failureOracle.failurePointActionId === activeStep.id
      ? detail.bundle.failureOracle.signature
      : undefined;

  const storedTokens = getStoredTokens(detail.id);
  const cliCommand = `npx reprobox verify ${detail.id}.repro --url ${targetUrl || "http://127.0.0.1:4001"}${verifyMode === "verify-live" ? " --live" : ""}`;
  const isLocalTarget = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(
    targetUrl,
  );
  const summary = summaryMutation.data?.summary ?? detail.summary;

  return (
    <div className="space-y-6">
      <header className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">{detail.title}</h1>
              <StatusBadge
                status={baselineData?.verdict ?? detail.baselineVerdict ?? baselineData?.status}
                showHelp
              />
            </div>
            <p className="font-mono text-xs text-slate-600 dark:text-slate-400">
              {detail.url}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-medium text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
                <ShieldCheck className="h-3.5 w-3.5" />
                {detail.redactionCount} {detail.redactionCount === 1 ? "secret" : "secrets"} redacted locally
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {detail.stepsPruned !== null
                  ? `${detail.stepsOriginal} → ${detail.stepsPruned} steps`
                  : `${detail.stepsOriginal} steps`}
              </span>
              {detail.bundle.unreplayable.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {detail.bundle.unreplayable.length} unreplayable channel(s)
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && (
              <button
                type="button"
                onClick={() => pruneMutation.mutate()}
                disabled={pruneMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                <Scissors className="h-3.5 w-3.5" />
                {pruneMutation.isPending ? "Pruning..." : "Prune steps"}
              </button>
            )}
            <a
              href={`/api/bundles/${detail.id}/download`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              .repro
            </a>
            <a
              href={`/api/bundles/${detail.id}/spec`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              repro.spec.ts (.zip)
            </a>
            {traceArtifact && (
              <a
                href={traceArtifact.url}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                trace.zip
              </a>
            )}
            {(storedTokens.shareToken || shareToken) && (
              <button
                type="button"
                onClick={() => {
                  const tok = shareToken ?? storedTokens.shareToken;
                  const shareUrl = `${location.origin}/s/${tok}`;
                  void navigator.clipboard.writeText(shareUrl);
                  setCopiedShare(true);
                  setTimeout(() => setCopiedShare(false), 1500);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                {copiedShare ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedShare ? "Link copied" : "Share link"}
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => deleteMutation.mutate()}
                disabled={deleteMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            {errorMsg}
          </div>
        )}
      </header>

      {!readOnly && (
        <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
          <form
            className="space-y-3 lg:col-span-2"
            onSubmit={(e) => {
              e.preventDefault();
              verifyMutation.mutate();
            }}
          >
            <h2 className="text-sm font-semibold">Verify a Patched Build</h2>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                required
                aria-label="Target URL"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://staging.example.com"
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:ring-2 focus:ring-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
              <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setVerifyMode("verify-stubbed")}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    verifyMode === "verify-stubbed"
                      ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                      : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  Stubbed
                </button>
                <button
                  type="button"
                  onClick={() => setVerifyMode("verify-live")}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    verifyMode === "verify-live"
                      ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                      : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  Live
                </button>
              </div>
              <button
                type="submit"
                disabled={verifyMutation.isPending}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                {verifyMutation.isPending ? "Starting..." : "Verify Fix"}
              </button>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
            <p className="font-semibold text-slate-800 dark:text-slate-200">
              Testing localhost? Use the CLI
            </p>
            <p className="mt-1 text-slate-600 dark:text-slate-400">
              {isLocalTarget
                ? "Private/loopback hosts are blocked by the server SSRF guard in production."
                : "Run verification locally against dev servers:"}
            </p>
            <div className="mt-2 flex items-center justify-between gap-2 rounded bg-white p-2 font-mono text-[11px] dark:bg-slate-900">
              <span className="truncate">{cliCommand}</span>
              <button
                type="button"
                aria-label="Copy CLI command"
                onClick={() => {
                  void navigator.clipboard.writeText(cliCommand);
                  setCopiedCli(true);
                  setTimeout(() => setCopiedCli(false), 1500);
                }}
                className="shrink-0 rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                {copiedCli ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </section>
      )}

      {detail.geminiEnabled && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-amber-500" />
                AI Root-Cause Analysis
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                AI-generated hypothesis grounded in captured evidence
              </p>
            </div>
            {!summary && !readOnly && (
              <button
                type="button"
                onClick={() => summaryMutation.mutate()}
                disabled={summaryMutation.isPending}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                {summaryMutation.isPending ? "Analyzing..." : "Explain with AI"}
              </button>
            )}
          </div>
          {summary && (
            <div className="mt-4 space-y-3 text-sm">
              <p className="font-medium text-slate-900 dark:text-slate-100">
                {summary.rootCauseHypothesis}
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Evidence
                  </h3>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                    {summary.evidence.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Suggested Checks
                  </h3>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                    {summary.suggestedChecks.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div
          role="tablist"
          aria-label="Bundle inspector sections"
          className="flex overflow-x-auto border-b border-slate-200 px-3 dark:border-slate-800"
        >
          {TABS.map((item, idx) => (
            <button
              key={item.id}
              role="tab"
              type="button"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setTab(TABS[(idx + 1) % TABS.length].id);
                if (e.key === "ArrowLeft")
                  setTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
              }}
              className={`border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
                tab === item.id
                  ? "border-rose-600 text-rose-600 dark:text-rose-400"
                  : "border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-4">
          {tab === "timeline" && (
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="max-h-[460px] space-y-1.5 overflow-y-auto pr-1 lg:col-span-5">
                {actions.map((action, idx) => {
                  const isFailure =
                    detail.bundle.failureOracle.failurePointActionId === action.id;
                  return (
                    <button
                      key={action.id}
                      ref={(el) => {
                        stepRefs.current[idx] = el;
                      }}
                      type="button"
                      onClick={() => setActiveStepIdx(idx)}
                      className={`flex w-full items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                        idx === activeStepIdx
                          ? "border-rose-500 bg-rose-50 dark:border-rose-600 dark:bg-rose-950/40"
                          : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-medium">
                          <span className="font-mono text-[11px] text-slate-500">
                            {action.id}
                          </span>
                          <span className="uppercase">{action.type}</span>
                          {isFailure && (
                            <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] text-white">
                              failure point
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-slate-600 dark:text-slate-400">
                          {action.value ??
                            action.url ??
                            action.key ??
                            action.fingerprint.text ??
                            action.fingerprint.tag}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400">
                        {action.ts}ms
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-4 lg:col-span-7">
                {stepScreenshot ? (
                  <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                    <img
                      src={stepScreenshot.url}
                      alt={`Step ${activeStepIdx + 1} screenshot`}
                      className="w-full"
                    />
                  </div>
                ) : (
                  <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-500 dark:border-slate-700">
                    {baselineData?.status === "queued" ||
                    baselineData?.status === "running"
                      ? "Baseline replay running — step screenshots will appear shortly..."
                      : "No screenshot available for this step."}
                  </div>
                )}

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                    <h3 className="font-semibold">
                      Network in step window ({activeStep?.id})
                    </h3>
                    {stepStubs.length === 0 ? (
                      <p className="mt-1 text-slate-500">
                        No requests triggered directly by this step.
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {stepStubs.map((s) => (
                          <li key={s.key} className="font-mono text-[11px]">
                            {s.key} → {s.sequence.map((e) => e.status).join(", ")}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                    <h3 className="font-semibold">Console / Oracle at step</h3>
                    {stepErrorMatch ? (
                      <p className="mt-1 font-mono text-[11px] text-rose-600 dark:text-rose-400">
                        {stepErrorMatch}
                      </p>
                    ) : (
                      <p className="mt-1 text-slate-500">
                        No error captured at this step.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "network" && (
            <div className="space-y-3">
              {detail.bundle.networkStubs.length === 0 ? (
                <p className="text-sm text-slate-500">No network stubs recorded.</p>
              ) : (
                detail.bundle.networkStubs.map((stub) => (
                  <div
                    key={stub.key}
                    className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold">{stub.key}</span>
                      <span className="text-slate-500">
                        {stub.sequence.length} recorded response(s)
                      </span>
                    </div>
                    <div className="mt-2 space-y-2">
                      {stub.sequence.map((entry, i) => (
                        <div
                          key={i}
                          className="rounded bg-slate-50 p-2 dark:bg-slate-950"
                        >
                          <div className="flex items-center justify-between font-mono text-[11px]">
                            <span
                              className={
                                entry.status >= 400
                                  ? "font-semibold text-rose-600 dark:text-rose-400"
                                  : "text-slate-700 dark:text-slate-300"
                              }
                            >
                              Status {entry.status} · {entry.latencyMs}ms
                              {entry.triggeredBy ? ` · ${entry.triggeredBy}` : ""}
                            </span>
                            {entry.body && (
                              <button
                                type="button"
                                onClick={() =>
                                  void navigator.clipboard.writeText(entry.body!)
                                }
                                className="rounded px-2 py-0.5 hover:bg-slate-200 dark:hover:bg-slate-800"
                              >
                                Copy body
                              </button>
                            )}
                          </div>
                          {entry.body && (
                            <pre className="mt-1 max-h-28 overflow-auto font-mono text-[11px] text-slate-600 dark:text-slate-400">
                              {entry.body.slice(0, 600)}
                              {entry.body.length > 600 ? "..." : ""}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === "console" && (
            <div className="space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <h3 className="font-semibold">Normalized Failure Signature</h3>
                {detail.bundle.failureOracle.signature ? (
                  <pre className="mt-2 overflow-x-auto rounded bg-rose-50 p-3 font-mono text-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                    {detail.bundle.failureOracle.signature}
                  </pre>
                ) : (
                  <p className="mt-1 text-slate-500">
                    No console/page error signature (silent UI failure).
                  </p>
                )}
              </div>
              {detail.bundle.failureOracle.domAssertion && (
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <h3 className="font-semibold">DOM Assertion</h3>
                  <p className="mt-1 font-mono">
                    Kind: {detail.bundle.failureOracle.domAssertion.kind} · Observed:{" "}
                    {JSON.stringify(
                      detail.bundle.failureOracle.domAssertion.observedText ?? "",
                    )}
                  </p>
                </div>
              )}
              {baselineData && baselineData.perRun[0]?.consoleErrors?.length ? (
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <h3 className="font-semibold">Baseline Run Console Errors</h3>
                  <ul className="mt-2 space-y-1 font-mono text-[11px] text-rose-700 dark:text-rose-300">
                    {baselineData.perRun[0].consoleErrors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}

          {tab === "spec" && (
            <div className="space-y-3">
              {specQuery.isLoading ? (
                <p className="text-sm text-slate-500">Generating Playwright test preview...</p>
              ) : specQuery.data ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    {Object.keys(specQuery.data.files).map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setSpecFile(name)}
                        className={`rounded-md border px-2.5 py-1 font-mono text-xs ${
                          specFile === name
                            ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                            : "border-slate-300 dark:border-slate-700"
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                  <CodeBlock
                    title={specFile}
                    lang={specFile.endsWith(".json") ? "json" : "typescript"}
                    code={specQuery.data.files[specFile] ?? ""}
                  />
                </>
              ) : (
                <p className="text-sm text-rose-600">Failed to load spec preview.</p>
              )}
            </div>
          )}

          {tab === "history" && (
            <div className="space-y-2">
              {detail.runs.length === 0 ? (
                <p className="text-sm text-slate-500">No runs recorded yet.</p>
              ) : (
                detail.runs.map((run) => (
                  <Link
                    key={run.id}
                    to={`/r/${run.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-xs hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold">{run.mode}</span>
                      {run.targetUrl && (
                        <span className="text-slate-500">{run.targetUrl}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusBadge status={run.verdict ?? run.status} />
                      <span className="font-mono text-[11px] text-slate-400">
                        {run.id}
                      </span>
                    </div>
                  </Link>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
