import { useState, type DragEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Upload, FileCode2, ShieldCheck } from "lucide-react";
import { api, getRecentIds, saveRecentBundle } from "../api.js";
import { StatusBadge } from "../components/StatusBadge.js";

export function HomePage() {
  const navigate = useNavigate();
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recentIds = getRecentIds();

  const bundlesQuery = useQuery({
    queryKey: ["bundles"],
    queryFn: api.listBundles,
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const text = await file.text();
      return api.uploadBundle(text);
    },
    onSuccess: (res) => {
      saveRecentBundle(res.id, {
        shareToken: res.shareToken,
        deleteToken: res.deleteToken,
      });
      navigate(`/b/${res.id}`, {
        state: { deleteTokenOnce: res.deleteToken, shareUrl: res.shareUrl },
      });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : String(err));
    },
  });

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    uploadMutation.mutate(file);
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="max-w-2xl space-y-2">
          <h1 className="text-2xl font-bold tracking-tight">
            Deterministic Web Bug Reproduction
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Upload a locally scrubbed <code>.repro</code> bundle recorded by the Chrome extension to replay it 3/3 times, prune redundant clicks, export a standalone Playwright test, and verify patched builds.
          </p>
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`mt-5 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition ${
            dragging
              ? "border-rose-500 bg-rose-50 dark:bg-rose-950/30"
              : "border-slate-300 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-600"
          }`}
        >
          <Upload className="h-8 w-8 text-slate-500" />
          <p className="mt-3 text-sm font-medium">
            {uploadMutation.isPending
              ? "Validating and auditing bundle..."
              : "Drop a .repro bundle here, or click to select"}
          </p>
          <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5" />
            Server runs detect-only secret audit before storing (25 MB max)
          </p>
          <input
            type="file"
            accept=".repro,.json"
            className="sr-only"
            disabled={uploadMutation.isPending}
            onChange={(e) => handleFiles(e.target.files)}
          />
        </label>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
          >
            {error}
          </div>
        )}
      </section>

      {recentIds.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            Recent Browser Uploads
          </h2>
          <div className="flex flex-wrap gap-2">
            {recentIds.map((id) => (
              <Link
                key={id}
                to={`/b/${id}`}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs hover:border-rose-400 dark:border-slate-800 dark:bg-slate-900"
              >
                {id}
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold">Uploaded Bundles</h2>
        {bundlesQuery.isLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Loading bundles...
          </div>
        ) : bundlesQuery.isError ? (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            Failed to load bundles: {(bundlesQuery.error as Error).message}
          </div>
        ) : !bundlesQuery.data?.length ? (
          <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            <FileCode2 className="h-8 w-8 text-slate-400" />
            <p className="mt-2">No bundles uploaded yet. Drop a <code>.repro</code> file above to get started.</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {bundlesQuery.data.map((b) => (
              <Link
                key={b.id}
                to={`/b/${b.id}`}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{b.title}</h3>
                    <p className="truncate font-mono text-xs text-slate-500">
                      {b.url}
                    </p>
                  </div>
                  <StatusBadge status={b.baselineVerdict ?? b.baselineStatus} />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    {b.stepsPruned !== null
                      ? `${b.stepsOriginal} → ${b.stepsPruned} steps`
                      : `${b.stepsOriginal} steps`}
                  </span>
                  <span>{b.redactionCount} redacted</span>
                  <span className="ml-auto font-mono text-[11px]">{b.id}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
