import type { Status } from "@reprobox/shared";
import { STATUS_COPY, toneClasses } from "../status.js";

export function StatusBadge({
  status,
  showHelp = false,
}: {
  status: Status | string | null | undefined;
  showHelp?: boolean;
}) {
  if (!status) {
    return (
      <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        Pending
      </span>
    );
  }
  const info = STATUS_COPY[status as Status];
  if (!info) {
    return (
      <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        {status}
      </span>
    );
  }

  return (
    <div className="inline-flex flex-col gap-1">
      <span
        className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${toneClasses(info.tone)}`}
      >
        {info.label}
      </span>
      {showHelp && (
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {info.explanation}{" "}
          <span className="font-medium text-slate-800 dark:text-slate-200">
            Next:
          </span>{" "}
          {info.nextAction}
        </p>
      )}
    </div>
  );
}
