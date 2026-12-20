import type { ReproBundle } from "../../../packages/shared/src/schema.js";
import { getServerUrl } from "./server-config.js";
import { toggleTheme } from "./theme.js";

interface UploadReceipt {
  clockSeed: number;
  server: string;
  id: string;
  shareUrl: string;
  dashboardUrl: string;
  deleteToken: string;
  latestRunId: string;
  latestRunLabel: string;
  stepsOriginal: number;
  stepsPruned: number | null;
  baselineVerdict: string | null;
}

interface RunApiResponse {
  id: string;
  status: string;
  verdict: string | null;
  error: string | null;
  warnings: string[];
  perRun: Array<{
    hit: boolean;
    stepsCompleted: number;
    failedStepId?: string;
  }>;
  pruneReport?: { before: number; after: number; replays: number } | null;
}

const RECEIPT_KEY = "uploadReceipt";
const ui = (id: string) => document.getElementById(id)!;
const status = ui("status");
const error = ui("error");
let bundle: ReproBundle | undefined;
let activeReceipt: UploadReceipt | undefined;
let verifyMode: "verify-stubbed" | "verify-live" = "verify-stubbed";
let clock: number | undefined;
let pollTimer: number | undefined;

const verdictLabels: Record<
  string,
  [string, "ok" | "bad" | "warn" | "neutral"]
> = {
  REPRODUCED: ["Reproduced (3/3)", "bad"],
  FLAKY: ["Flaky", "warn"],
  NOT_REPRODUCED: ["Not Reproduced", "neutral"],
  VERIFIED_FIXED: ["Verified Fixed", "ok"],
  PARTIAL_FIX: ["Partial Fix", "warn"],
  LOCATOR_DRIFT: ["Locator Drift", "warn"],
  AUTH_REQUIRED: ["Auth Required", "warn"],
  UNSUPPORTED_FRAME: ["Unsupported Frame", "neutral"],
  INFRA_ERROR: ["Infra Error", "bad"],
};

async function command(cmd: string, extra: object = {}) {
  const response = await chrome.runtime.sendMessage({ cmd, ...extra });
  if (response?.error) throw new Error(response.error);
  return response;
}

function updateTime(started: number) {
  const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
  ui("elapsed").textContent = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

function showError(reason: unknown) {
  error.textContent =
    reason instanceof Error
      ? reason.message
      : "Something went wrong. Please try again.";
  error.hidden = false;
}

async function saveReceipt(receipt: UploadReceipt | undefined): Promise<void> {
  activeReceipt = receipt;
  if (!receipt) {
    await chrome.storage.local.remove(RECEIPT_KEY);
    return;
  }
  await chrome.storage.local.set({ [RECEIPT_KEY]: receipt });
}

function syncStepsDisplay() {
  if (!bundle) return;
  if (activeReceipt && activeReceipt.stepsPruned !== null) {
    ui("steps").textContent =
      activeReceipt.stepsOriginal + " → " + activeReceipt.stepsPruned;
  } else {
    ui("steps").textContent = String(bundle.actions.length);
  }
}

function applyVerifyGuard() {
  const verifyBtn = ui("verify-run") as HTMLButtonElement;
  const ready = activeReceipt?.baselineVerdict === "REPRODUCED";
  verifyBtn.disabled = !ready;
  verifyBtn.title = ready
    ? ""
    : "Wait for baseline Reproduced (3/3) before verifying";
}

function renderRunState(run: RunApiResponse, label: string) {
  ui("run-kind").textContent = label;
  const badge = ui("run-badge");
  const note = ui("run-note");
  if (run.status === "queued" || run.status === "running") {
    badge.textContent = run.status === "queued" ? "Queued…" : "Running…";
    badge.dataset.tone = "neutral";
    note.textContent =
      run.status === "queued"
        ? "Waiting in server replay queue…"
        : "Running isolated browser replay…";
    return;
  }

  const [text, tone] = run.verdict
    ? (verdictLabels[run.verdict] ?? [run.verdict, "neutral"])
    : [run.status === "error" ? "Failed" : "Done", "bad"];
  badge.textContent = text;
  badge.dataset.tone = tone;

  if (run.error) {
    const isPrivate = /private|loopback|127\.0\.0\.1|localhost|ssrf/i.test(
      run.error,
    );
    note.textContent = isPrivate
      ? run.error +
        " Hosted servers block localhost URLs; use a public URL or the CLI."
      : run.error;
    return;
  }

  if (run.pruneReport) {
    note.textContent =
      run.pruneReport.before +
      " → " +
      run.pruneReport.after +
      " steps (" +
      run.pruneReport.replays +
      " trial replays)";
    return;
  }

  const hits = run.perRun.filter((r) => r.hit).length;
  const total = run.perRun.length;
  const firstStep = run.perRun.find((r) => r.failedStepId)?.failedStepId;
  const parts = total ? [hits + "/" + total + " hits"] : [];
  if (firstStep) parts.push("at " + firstStep);
  if (run.warnings.length) parts.push(run.warnings[0]);
  note.textContent = parts.join(" · ") || "Completed.";
}

async function fetchRunStatus(
  receipt: UploadReceipt,
  runId: string,
  label: string,
) {
  window.clearTimeout(pollTimer);
  try {
    const res = await fetch(new URL("/api/runs/" + runId, receipt.server));
    if (!res.ok) throw new Error("Run status HTTP " + res.status);
    const run = (await res.json()) as RunApiResponse;
    renderRunState(run, label);

    if (run.status === "queued" || run.status === "running") {
      pollTimer = window.setTimeout(() => {
        void fetchRunStatus(receipt, runId, label);
      }, 1200);
      return;
    }

    let changed = false;
    if (label === "Baseline" && run.verdict) {
      receipt.baselineVerdict = run.verdict;
      changed = true;
    }
    if (run.pruneReport) {
      receipt.stepsPruned = run.pruneReport.after;
      changed = true;
      syncStepsDisplay();
    }
    if (changed) await saveReceipt(receipt);
    applyVerifyGuard();
  } catch (err) {
    ui("run-note").textContent =
      err instanceof Error ? err.message : "Could not check run status.";
  }
}

function showUploadedReceipt(receipt: UploadReceipt) {
  activeReceipt = receipt;
  ui("management-token").textContent = receipt.deleteToken;
  ui("receipt").hidden = false;
  ui("upload").hidden = true;
  ui("copy").hidden = !receipt.shareUrl;
  ui("server-panel").hidden = false;
  const urlInput = ui("verify-url") as HTMLInputElement;
  if (!urlInput.value && bundle) urlInput.value = bundle.meta.url;
  status.textContent = "Recording uploaded.";
  syncStepsDisplay();
  applyVerifyGuard();
  void fetchRunStatus(receipt, receipt.latestRunId, receipt.latestRunLabel);
}

async function refresh() {
  window.clearTimeout(pollTimer);
  const data = await command("status");
  bundle = data.bundle;
  const ready = Boolean(bundle && !data.recording);
  document.body.dataset.state = data.recording
    ? "recording"
    : ready
      ? "ready"
      : "idle";
  ui("start").hidden = data.recording;
  ui("stop").hidden = !data.recording;
  ui("preview").hidden = !ready;
  ui("receipt").hidden = ui("copy").hidden = ui("server-panel").hidden = true;
  ui("upload").hidden = false;
  ui("management-token").textContent = "";
  activeReceipt = undefined;
  window.clearInterval(clock);
  if (data.recording) {
    updateTime(data.started);
    clock = window.setInterval(() => updateTime(data.started), 1000);
    status.textContent = "Recording now.";
    ui("hint").textContent =
      "Repeat the steps that trigger the bug. You can close this popup while recording.";
  } else if (bundle) {
    status.textContent = "Recording ready.";
    ui("hint").textContent = new URL(bundle.meta.url).host;
    ui("steps").textContent = String(bundle.actions.length);
    ui("requests").textContent = String(
      bundle.networkStubs.reduce((n, s) => n + s.sequence.length, 0),
    );
    const oracle = bundle.failureOracle;
    ui("errors").textContent = String(
      oracle.failedRequests.length + Number(!!oracle.signature),
    );
    ui("redacted").textContent = String(bundle.meta.redactionCount);

    const saved = (await chrome.storage.local.get(RECEIPT_KEY))[RECEIPT_KEY] as
      | UploadReceipt
      | undefined;
    if (saved && saved.clockSeed === bundle.meta.clockSeed) {
      showUploadedReceipt(saved);
    }
  } else {
    status.textContent = "Record a bug.";
    ui("hint").textContent =
      "Reload this tab, then repeat the steps that trigger the bug.";
  }
}

function button(id: string, handler: () => Promise<void>) {
  ui(id).onclick = async () => {
    const buttons = document.querySelectorAll("main button");
    buttons.forEach((b) => b.setAttribute("disabled", ""));
    ui(id).setAttribute("aria-busy", "true");
    error.hidden = true;
    try {
      await handler();
    } catch (reason) {
      showError(reason);
    } finally {
      buttons.forEach((b) => b.removeAttribute("disabled"));
      ui(id).removeAttribute("aria-busy");
      if (activeReceipt) applyVerifyGuard();
    }
  };
}

ui("theme").onclick = toggleTheme;
ui("settings").onclick = () =>
  chrome.runtime.openOptionsPage().catch(showError);

for (const [id, mode] of [
  ["mode-stubbed", "verify-stubbed"],
  ["mode-live", "verify-live"],
] as const) {
  ui(id).onclick = () => {
    verifyMode = mode;
    ui("mode-stubbed").setAttribute(
      "aria-pressed",
      String(mode === "verify-stubbed"),
    );
    ui("mode-live").setAttribute(
      "aria-pressed",
      String(mode === "verify-live"),
    );
  };
}

button("start", async () => {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const requested = new URL(location.href).searchParams.get("tab");
  const tab = tabs.find(
    (t) =>
      (requested ? t.id === Number(requested) : t.active) &&
      /^https?:/.test(t.url ?? ""),
  );
  if (!tab)
    throw new Error("Open an HTTP or HTTPS website first, then try again.");
  await saveReceipt(undefined);
  await command("start", { tabId: tab.id });
  await refresh();
});

button("stop", async () => {
  await saveReceipt(undefined);
  await command("stop");
  await refresh();
});

button("download", async () => {
  if (!bundle) return;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(bundle)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "recording.repro";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});

button("upload", async () => {
  if (!bundle) return;
  const server = await getServerUrl();
  const response = await fetch(new URL("/api/bundles", server), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bundle),
  }).catch(() => {
    throw new Error(
      "Couldn’t reach the upload server. Check the address in Settings.",
    );
  });
  if (!response.ok) {
    let reason = "Upload failed (" + response.status + ").";
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) reason = payload.error;
    } catch {
      /* Ignore parse errors */
    }
    throw new Error(reason);
  }
  const uploaded = (await response.json()) as {
    id: string;
    shareUrl: string;
    dashboardUrl: string;
    deleteToken: string;
    baselineRunId: string;
  };
  const receipt: UploadReceipt = {
    clockSeed: bundle.meta.clockSeed,
    server,
    id: uploaded.id,
    shareUrl: uploaded.shareUrl,
    dashboardUrl: uploaded.dashboardUrl,
    deleteToken: uploaded.deleteToken,
    latestRunId: uploaded.baselineRunId,
    latestRunLabel: "Baseline",
    stepsOriginal: bundle.actions.length,
    stepsPruned: null,
    baselineVerdict: null,
  };
  await saveReceipt(receipt);
  showUploadedReceipt(receipt);
});

async function startServerRun(
  path: string,
  label: string,
  payload?: object,
): Promise<void> {
  if (!activeReceipt) throw new Error("Upload the recording first.");
  const headers: Record<string, string> = {
    "x-delete-token": activeReceipt.deleteToken,
  };
  if (payload) headers["Content-Type"] = "application/json";
  const res = await fetch(new URL(path, activeReceipt.server), {
    method: "POST",
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!res.ok) {
    let detail = label + " failed (" + res.status + ")";
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) detail = body.error;
    } catch {
      /* Ignore parse errors */
    }
    throw new Error(detail);
  }
  const data = (await res.json()) as { runId: string };
  activeReceipt.latestRunId = data.runId;
  activeReceipt.latestRunLabel = label;
  await saveReceipt(activeReceipt);
  void fetchRunStatus(activeReceipt, data.runId, label);
}

button("prune-btn", async () => {
  if (!activeReceipt) return;
  await startServerRun("/api/bundles/" + activeReceipt.id + "/prune", "Prune");
});

button("verify-run", async () => {
  if (!activeReceipt) return;
  const rawUrl = (ui("verify-url") as HTMLInputElement).value.trim();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Enter a valid http:// or https:// target URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Target URL must start with http:// or https://.");
  }
  const label = verifyMode === "verify-live" ? "Verify Live" : "Verify Stubbed";
  await startServerRun("/api/bundles/" + activeReceipt.id + "/runs", label, {
    mode: verifyMode,
    targetUrl: parsed.href,
    runs: 3,
  });
});

button("export-spec", async () => {
  if (!activeReceipt) return;
  const res = await fetch(
    new URL("/api/bundles/" + activeReceipt.id + "/spec", activeReceipt.server),
  );
  if (!res.ok) throw new Error("Spec download failed (" + res.status + ").");
  const blobUrl = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = activeReceipt.id + "-spec.zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
});

button("open-dashboard", async () => {
  if (!activeReceipt) return;
  const target = new URL("/b/" + activeReceipt.id, activeReceipt.server);
  target.hash = "token=" + encodeURIComponent(activeReceipt.deleteToken);
  await chrome.tabs.create({ url: target.href });
});

for (const id of ["copy", "copy-token"]) {
  const label = ui(id).textContent;
  let reset: number | undefined;
  button(id, async () => {
    await navigator.clipboard.writeText(
      id === "copy"
        ? (activeReceipt?.shareUrl ?? "")
        : ui("management-token").textContent!,
    );
    window.clearTimeout(reset);
    ui(id).textContent = "Copied!";
    reset = window.setTimeout(() => {
      ui(id).textContent = label;
    }, 1600);
  });
}

void refresh().catch((reason) => {
  status.textContent = "Recorder unavailable.";
  ui("hint").textContent = "Reopen the extension to try again.";
  showError(reason);
});
