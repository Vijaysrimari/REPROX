import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Download } from "lucide-react";
import { api } from "../api.js";
import { BeforeAfterPanel } from "../components/BeforeAfterPanel.js";
import { StatusBadge } from "../components/StatusBadge.js";

export function RunDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const [liveProgress, setLiveProgress] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["run", id],
    queryFn: () => api.getRun(id),
    enabled: Boolean(id),
  });

  const status = query.data?.status;
  useEffect(() => {
    if (!id || (status !== "queued" && status !== "running")) return;
    const source = new EventSource(`/api/runs/${id}/events`);
    source.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: string;
          status?: string;
          step?: number;
          total?: number;
          verdict?: string;
          error?: string;
        };
        if (msg.type === "progress" && msg.step && msg.total) {
          setLiveProgress(`Step ${msg.step} of ${msg.total}`);
        } else if (msg.type === "status") {
          setLiveProgress(`Status: ${msg.status ?? "running"}`);
        } else if (msg.type === "done" || msg.type === "error") {
          setLiveProgress(null);
          void queryClient.invalidateQueries({ queryKey: ["run", id] });
          source.close();
        }
      } catch {
        /* Ignore malformed event */
      }
    };
    source.onerror = () => {
      source.close();
    };
    return () => source.close();
  }, [id, status, queryClient]);

  if (query.isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading run details...
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
        Run not found: {(query.error as Error)?.message ?? "Unknown error"}
      </div>
    );
  }

  const run = query.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={`/b/${run.bundleId}`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to bundle {run.bundleId}
        </Link>
        <span className="font-mono text-xs text-slate-500">{run.id}</span>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <h1 className="text-lg font-bold capitalize">{run.mode} run</h1>
              <StatusBadge status={run.verdict ?? run.status} showHelp />
            </div>
            {run.targetUrl && (
              <p className="font-mono text-xs text-slate-500">
                Target: {run.targetUrl}
              </p>
            )}
            {liveProgress && (
              <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                {liveProgress}
              </p>
            )}
            {run.pruneReport && (
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Pruned: {run.pruneReport.before} → {run.pruneReport.after} steps
                ({run.pruneReport.replays} trial replays)
              </p>
            )}
            {run.error && (
              <p className="rounded bg-rose-50 p-2 font-mono text-xs text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
                {run.error}
              </p>
            )}
          </div>
        </div>

        {run.warnings.length > 0 && (
          <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <h2 className="font-semibold">Warnings</h2>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {run.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <BeforeAfterPanel
        artifacts={run.artifacts}
        perRun={run.perRun}
        verdict={run.verdict}
      />

      <section className="space-y-3">
        <h2 className="text-base font-semibold">Per-Run Breakdown</h2>
        {run.perRun.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Waiting for run execution results...
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {run.perRun.map((item, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>Run #{idx + 1}</span>
                  <span className="font-mono uppercase">{item.outcome}</span>
                </div>
                <dl className="mt-2 space-y-1 text-slate-600 dark:text-slate-400">
                  <div>Steps completed: {item.stepsCompleted}</div>
                  <div>Duration: {item.durationMs}ms</div>
                  <div>
                    Oracle parts: sig={String(item.oracleParts.signature)} ·
                    dom=
                    {String(item.oracleParts.dom)} · req=
                    {String(item.oracleParts.requests)}
                  </div>
                  {item.failedStepId && (
                    <div className="text-rose-600 dark:text-rose-400">
                      Failed step: {item.failedStepId}
                    </div>
                  )}
                  {item.unmatchedRequests.length > 0 && (
                    <div className="text-amber-600 dark:text-amber-400">
                      Unmatched: {item.unmatchedRequests.join(", ")}
                    </div>
                  )}
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      {run.artifacts.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold">Artifacts</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {run.artifacts.map((art) => (
              <a
                key={art.id}
                href={art.url}
                download
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                {art.name} ({Math.max(1, Math.round(art.bytes / 1024))} KB)
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
