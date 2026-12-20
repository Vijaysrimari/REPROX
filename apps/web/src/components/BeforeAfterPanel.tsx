import { useState } from "react";
import type { ArtifactItem, PerRunItem } from "../api.js";

export function BeforeAfterPanel({
  artifacts,
  perRun,
  verdict,
}: {
  artifacts: ArtifactItem[];
  perRun: PerRunItem[];
  verdict: string | null;
}) {
  const [split, setSplit] = useState(50);
  const [showDiff, setShowDiff] = useState(false);

  const before = artifacts.find((a) => a.kind === "before");
  const after = artifacts.find((a) => a.kind === "after");
  const diff = artifacts.find((a) => a.kind === "diff");

  if (!before || !after) return null;

  const firstRun = perRun[0];
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Before / After Comparison</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Baseline failure point vs. patched target observation window (
            {verdict ?? "pending"})
          </p>
        </div>
        {diff && (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 py-1 text-xs font-medium dark:border-slate-700">
            <input
              type="checkbox"
              checked={showDiff}
              onChange={(e) => setShowDiff(e.target.checked)}
            />
            Pixelmatch diff overlay
          </label>
        )}
      </div>

      <div className="relative mx-auto max-w-3xl overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950">
        <img
          src={after.url}
          alt="Patched build after replay"
          className="block w-full select-none"
        />
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        >
          <img
            src={before.url}
            alt="Original buggy baseline"
            className="block w-full select-none"
          />
        </div>
        {showDiff && diff && (
          <img
            src={diff.url}
            alt="Pixelmatch diff overlay"
            className="pointer-events-none absolute inset-0 w-full opacity-75 mix-blend-multiply dark:mix-blend-screen"
          />
        )}
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-rose-500"
          style={{ left: `${split}%` }}
        />
        <span className="absolute top-2 left-2 rounded bg-slate-900/75 px-2 py-0.5 text-[11px] font-medium text-white">
          Before (Buggy)
        </span>
        <span className="absolute top-2 right-2 rounded bg-slate-900/75 px-2 py-0.5 text-[11px] font-medium text-white">
          After (Target)
        </span>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <label
          className="text-xs font-medium text-slate-600 dark:text-slate-400"
          htmlFor="split-slider"
        >
          Split: {split}%
        </label>
        <input
          id="split-slider"
          type="range"
          min={0}
          max={100}
          value={split}
          onChange={(e) => setSplit(Number(e.target.value))}
          className="w-full accent-rose-600"
        />
      </div>

      {firstRun && (
        <div className="mt-4 grid gap-3 rounded-lg bg-slate-50 p-3 text-xs md:grid-cols-3 dark:bg-slate-950">
          <div>
            <span className="font-semibold">Error Signature:</span>{" "}
            {firstRun.oracleParts.signature ? "Still fires" : "Resolved"}
          </div>
          <div>
            <span className="font-semibold">DOM Assertion:</span>{" "}
            {firstRun.oracleParts.dom ? "Still failing" : "Cleared"}
          </div>
          <div>
            <span className="font-semibold">Page Blank Check:</span>{" "}
            {firstRun.blank ? "Blank body" : "Rendered content"}
          </div>
        </div>
      )}
    </section>
  );
}
