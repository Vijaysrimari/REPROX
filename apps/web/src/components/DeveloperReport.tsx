import { useMemo, useState } from "react";
import {
  buildEvidence,
  buildReport,
  formatAnalysis,
  type AiSummary,
} from "@reprobox/shared";
import { Copy, Download, Sparkles, ArrowDownRight } from "lucide-react";
import {
  AnalysisError,
  type BundleDetailResponse,
  type RunDetailResponse,
} from "../api.js";
import "./report.css";

interface Props {
  detail: BundleDetailResponse;
  replay?: RunDetailResponse;
  summary?: AiSummary | null;
  canAnalyze: boolean;
  pending: boolean;
  error: Error | null;
  storedToken?: string;
  analyze: (token: string) => void;
  inspect: (index: number) => void;
}

function Points({ items }: { items: string[] }) {
  return (
    <ul>
      {items.map((value, i) => (
        <li key={i}>{value}</li>
      ))}
    </ul>
  );
}

export function DeveloperReport({
  detail,
  replay,
  summary,
  canAnalyze,
  pending,
  error,
  storedToken,
  analyze,
  inspect,
}: Props) {
  const report = useMemo(
    () => buildReport(detail.bundle, replay),
    [detail.bundle, replay],
  );
  const [feedback, setFeedback] = useState("");
  const [manualToken, setManualToken] = useState("");
  const tokenFormat = /^[\w-]{32}$/;
  const needToken =
    !storedToken ||
    !tokenFormat.test(storedToken) ||
    (error instanceof AnalysisError && error.needsToken) ||
    !!manualToken;
  const token = (needToken ? manualToken : storedToken).trim();
  const validToken = tokenFormat.test(token);
  // A truncated label can end in half an emoji. Keep the download URL encodable.
  const text = (
    report.text + (summary ? "\n\n" + formatAnalysis(summary) : "")
  ).replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
  const step = report.step;
  return (
    <section className="report" aria-label="Developer report">
      <div className="report-top">
        <h2>Developer report</h2>
        <div>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                setFeedback("Report copied");
              } catch {
                setFeedback(
                  "Clipboard unavailable. Download the report instead.",
                );
              }
            }}
          >
            <Copy size={15} />
            Copy report
          </button>
          <a
            download={detail.id + "-report.txt"}
            href={"data:text/plain;charset=utf-8," + encodeURIComponent(text)}
          >
            <Download size={15} />
            Download report
          </a>
        </div>
      </div>
      {feedback && <p role="status">{feedback}</p>}
      <p className="report-meta">{report.baseline}</p>
      <div className="report-grid">
        <div>
          <h3>What happened</h3>
          <p>{report.location}</p>
          <Points items={report.facts} />
          {step && (
            <button onClick={() => inspect(step - 1)}>
              Inspect step {step}
              <ArrowDownRight size={15} />
            </button>
          )}
        </div>
        <div>
          <h3>Where to investigate</h3>
          <Points items={report.checks} />
        </div>
      </div>
      <p className="report-next">
        <strong>Verify the change. </strong>
        {report.verification}
      </p>
      {(summary || canAnalyze) && (
        <div className="report-ai">
          {summary ? (
            <>
              <h3>
                <Sparkles size={16} />
                AI hypothesis · verify against your code
              </h3>
              <p>{summary.rootCauseHypothesis}</p>
              <div className="report-grid">
                <div>
                  <h3>Supporting evidence</h3>
                  <Points items={summary.evidence} />
                </div>
                <div>
                  <h3>DevTools checks</h3>
                  <Points items={summary.suggestedChecks} />
                </div>
              </div>
              <h3>Suggested fix</h3>
              <p>{summary.fixStrategy}</p>
              <h3>Regression checks</h3>
              <Points items={summary.verification} />
            </>
          ) : (
            <>
              <details>
                <summary>Preview evidence sent to Gemini</summary>
                <pre>
                  {JSON.stringify(
                    buildEvidence(detail.bundle, replay?.verdict),
                    null,
                    2,
                  )}
                </pre>
              </details>
              <p>
                Gemini receives this diagnostic summary. Its answer is saved
                with the bundle and visible to anyone with the share link.
              </p>
              {needToken && (
                <label className="report-token">
                  Management token
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={manualToken}
                    onChange={(event) => setManualToken(event.target.value)}
                    disabled={pending}
                    aria-describedby="report-token-help"
                  />
                  <span id="report-token-help">
                    Use the 32-character token from the upload receipt. The
                    Gemini key belongs on the server. If you lost the token,
                    upload the .repro file again.
                  </span>
                </label>
              )}
              <button
                disabled={
                  pending ||
                  !validToken ||
                  !replay ||
                  ["queued", "running"].includes(replay.status)
                }
                onClick={() => analyze(token)}
              >
                <Sparkles size={15} />
                {pending ? "Analyzing…" : "Explain with AI"}
              </button>
              {error && (
                <p role="alert">
                  {error instanceof AnalysisError
                    ? error.message
                    : "Couldn’t reach the dashboard. Check your connection and retry."}{" "}
                  The local report is still available.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
