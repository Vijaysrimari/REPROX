import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../api.js";
import { BundleView } from "../components/BundleView.js";

export function SharePage() {
  const { token = "" } = useParams();

  const query = useQuery({
    queryKey: ["share", token],
    queryFn: () => api.getSharedBundle(token),
    enabled: Boolean(token),
  });

  if (query.isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading shared bundle...
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-3 rounded-xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
        <p>
          Shared bundle unavailable:{" "}
          {(query.error as Error)?.message ?? "Expired or invalid token"}
        </p>
        <Link to="/" className="inline-block underline">
          Upload a new bundle
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        Read-only shared view
      </div>
      <BundleView detail={query.data} shareToken={token} />
    </div>
  );
}
