import { useState, useEffect, useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
  Upload,
  Download,
  FileBox,
  ArrowUpRight,
  X,
  Play,
  History,
  CircleHelp,
} from "lucide-react";
import { api, getRecentIds, saveRecentBundle } from "../api.js";
import { StatusBadge } from "../components/StatusBadge.js";

import { SampleReplay } from "../components/SampleReplay.js";
import { DashboardGuide } from "../components/DashboardExtras.js";
import "../motion.css";

export function HomePage() {
  const [playing, setPlaying] = useState(false);
  const [playSession, restart] = useState(0);
  const modal = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogKind, setDialogKind] = useState<
    "upload" | "guide" | "extension"
  >("upload");
  const home = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("arrived");
        observer.unobserve(entry.target);
      }
    });
    home.current
      ?.querySelectorAll(".recent, .workflow h2, .workflow li, .faq")
      .forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (["#upload", "#guide", "#extension"].includes(location.hash)) {
      const next =
        location.hash === "#guide"
          ? "guide"
          : location.hash === "#extension"
            ? "extension"
            : "upload";
      setDialogKind(next);
      if (next !== "upload") setError(null);
      modal.current?.showModal();
    } else {
      modal.current?.close();
      const section = document.getElementById(location.hash.slice(1));
      if (section) section.scrollIntoView();
      else window.scrollTo(0, 0);
    }
  }, [location]);
  const recentIds = getRecentIds();

  const bundlesQuery = useQuery({
    queryKey: ["bundles", recentIds],
    queryFn: () => api.listBundles(recentIds),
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
    if (!file || uploadMutation.isPending) return;
    if (file.size > 25 * 1024 * 1024) {
      setError("Bundle exceeds the 25 MB upload limit.");
      return;
    }
    setError(null);
    uploadMutation.mutate(file);
  };

  return (
    <div
      ref={home}
      className="home"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!modal.current?.open) navigate("/#upload");
        setDialogKind("upload");
        handleFiles(e.dataTransfer.files);
      }}
    >
      <section className="hero">
        <h1>
          Reproduce the bug.
          <br />
          <span>
            Verify the{" "}
            <em>
              fix.
              <svg
                aria-hidden="true"
                viewBox="0 0 100 14"
                preserveAspectRatio="none"
              >
                <path pathLength="1" d="M3 10 Q45 -1 96 5 Q83 6 69 11" />
              </svg>
            </em>
          </span>
        </h1>
        <div className="intro">
          <p>
            Turn a browser recording into a repeatable Playwright test. Replay
            the failure, trim the steps, and check your fix.
          </p>
          <div className="actions">
            <Link to="/#upload" className="primary">
              <Upload size={17} />
              Upload bundle
            </Link>
            <a
              href="/api/extension.zip"
              download="reprobox-extension.zip"
              className="secondary"
              onClick={() => navigate("/#extension")}
            >
              <Download size={16} />
              Download extension
            </a>
            <Link
              to="/#sample"
              className="secondary"
              onClick={() => {
                restart((v) => v + 1);
                setPlaying(true);
              }}
            >
              <Play size={15} fill="currentColor" />
              Play demo
            </Link>
          </div>
        </div>
      </section>
      <div className="replay-stage">
        <SampleReplay
          key={playSession}
          playing={playing}
          setPlaying={setPlaying}
        />
      </div>
      <section id="recent" className="recent">
        <h2>
          <History size={22} /> Recent bundles
        </h2>
        {bundlesQuery.isLoading ? (
          <p role="status">Loading recordings…</p>
        ) : bundlesQuery.isError ? (
          <p role="alert">
            Couldn’t load your recordings.{" "}
            <button onClick={() => void bundlesQuery.refetch()}>Retry</button>
          </p>
        ) : bundlesQuery.data?.length ? (
          bundlesQuery.data.map((b) => (
            <Link key={b.id} className="recent-row" to={"/b/" + b.id}>
              <FileBox size={20} />
              <span>
                <strong>{b.title}</strong>
                <small>
                  {new Date(b.createdAt).toLocaleString()} ·{" "}
                  {b.stepsPruned ?? b.stepsOriginal} steps · {b.redactionCount}{" "}
                  redacted
                </small>
              </span>
              <StatusBadge status={b.baselineVerdict ?? b.baselineStatus} />
              <ArrowUpRight size={16} />
            </Link>
          ))
        ) : (
          <div className="empty">
            <FileBox size={21} /> Your uploaded recordings will appear here.
            <Link to="/#upload">Upload a bundle</Link>
          </div>
        )}
      </section>
      <DashboardGuide />
      {dragging && !modal.current?.open && (
        <div className="drag-cover">Drop your .repro file here</div>
      )}
      <dialog
        ref={modal}
        aria-labelledby="dialog-title"
        onClose={() => {
          setError(null);
          if (["#upload", "#guide", "#extension"].includes(location.hash))
            navigate("/", { replace: true });
        }}
      >
        <button
          className="close"
          aria-label="Close"
          onClick={() => modal.current?.close()}
        >
          <X size={19} />
        </button>
        <h2 id="dialog-title">
          {dialogKind === "guide"
            ? "How ReproBox works"
            : dialogKind === "extension"
              ? "Install the Chrome extension"
              : "Upload a bundle"}
        </h2>
        {dialogKind === "extension" ? (
          <>
            <ol>
              <li>
                <strong>Download and unzip</strong>{" "}
                <code>reprobox-extension.zip</code>. It is pre-configured to
                talk to this ReproBox server (
                <code>{window.location.origin}</code>).
              </li>
              <li>
                <strong>Enable in Chrome.</strong> Open{" "}
                <code>chrome://extensions</code>, switch on{" "}
                <strong>Developer mode</strong>, click{" "}
                <strong>Load unpacked</strong>, and select the extracted folder.
              </li>
              <li>
                <strong>Record, Prune &amp; Verify.</strong> Open any site,
                record the bug, then upload, prune steps, verify patched URLs,
                and export <code>repro.spec.ts</code> right inside the popup.
              </li>
            </ol>
            <div className="actions" style={{ marginTop: 18 }}>
              <a
                href="/api/extension.zip"
                download="reprobox-extension.zip"
                className="primary"
              >
                <Download size={16} />
                Download reprobox-extension.zip
              </a>
            </div>
          </>
        ) : dialogKind === "guide" ? (
          <ol>
            <li>
              <strong>Record the bug.</strong> Open ReproBox in Chrome, choose
              Reload and record, and repeat the failing steps.
            </li>
            <li>
              <strong>Save the recording.</strong> For a silent error, click
              Mark as wrong and select the incorrect text. Stop and download the
              .repro file.
            </li>
            <li>
              <strong>Check the fix.</strong> Upload the bundle. Once the
              failure reproduces in three runs, enter your patched URL and
              choose Verify Fix.
            </li>
          </ol>
        ) : (
          <>
            <label className="drop" data-active={dragging}>
              <Upload size={28} />
              <strong>
                {uploadMutation.isPending
                  ? "Auditing bundle…"
                  : "Drop a .repro file here"}
              </strong>
              <span>or choose a file · 25 MB maximum</span>
              <input
                type="file"
                aria-label="Choose recording"
                className="sr-only"
                accept=".repro,.json"
                disabled={uploadMutation.isPending}
                onChange={(e) => {
                  handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
            <p className="hint">
              The server checks for exposed secrets before saving your
              recording.
            </p>
            {error && <p role="alert">{error}</p>}
            <Link to="/#guide" className="help">
              <CircleHelp size={16} /> How do I record a bug?
            </Link>
          </>
        )}
      </dialog>
    </div>
  );
}
