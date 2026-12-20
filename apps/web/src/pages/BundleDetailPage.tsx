import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { api, saveRecentBundle } from "../api.js";
import { BundleView } from "../components/BundleView.js";

export function BundleDetailPage() {
  const { id = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? {}) as {
    deleteTokenOnce?: string;
    shareUrl?: string;
  };
  const [dismissedBanner, setDismissedBanner] = useState(false);

  useEffect(() => {
    const match = location.hash.match(/^#token=(.+)$/);
    if (!match || !id) return;
    let token = match[1];
    try {
      token = decodeURIComponent(match[1]);
    } catch {
      /* Use raw token if decoding fails */
    }
    saveRecentBundle(id, { deleteToken: token });
    navigate(location.pathname + location.search, {
      replace: true,
      state: { deleteTokenOnce: token },
    });
  }, [id, location.hash, location.pathname, location.search, navigate]);

  const query = useQuery({
    queryKey: ["bundle", id],
    queryFn: async () => {
      const data = await api.getBundle(id);
      saveRecentBundle(data.id);
      return data;
    },
    enabled: Boolean(id),
  });

  if (query.isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading bundle details...
      </div>
    );
  }
  if (query.isError || !query.data) {
    return (
      <div className="space-y-3 rounded-xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
        <p>
          Failed to load bundle:{" "}
          {(query.error as Error)?.message ?? "Not found"}
        </p>
        <Link to="/" className="inline-block underline">
          Return to home
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {state.deleteTokenOnce && !dismissedBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 shrink-0" />
            <span>
              <strong>Save your delete token (shown once):</strong>{" "}
              <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono dark:bg-slate-900">
                {state.deleteTokenOnce}
              </code>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedBanner(true)}
            className="rounded border border-amber-400 px-2.5 py-1 font-medium hover:bg-amber-100 dark:border-amber-600 dark:hover:bg-amber-900"
          >
            Dismiss
          </button>
        </div>
      )}
      <BundleView detail={query.data} />
    </div>
  );
}
