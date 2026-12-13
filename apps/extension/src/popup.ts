import type { ReproBundle } from "../../../packages/shared/src/schema.js";
import { toggleTheme } from "./theme.js";

const ui = (id: string) => document.getElementById(id)!;
const status = ui("status");
const error = ui("error");
let bundle: ReproBundle | undefined;
let link = "";
let clock: number | undefined;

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

async function refresh() {
  const data = await command("status");
  bundle = data.bundle;
  const ready = bundle && !data.recording;
  document.body.dataset.state = data.recording
    ? "recording"
    : ready
      ? "ready"
      : "idle";
  ui("start").hidden = data.recording;
  ui("stop").hidden = !data.recording;
  ui("preview").hidden = !ready;
  ui("receipt").hidden = ui("copy").hidden = true;
  ui("upload").hidden = false;
  ui("management-token").textContent = link = "";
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
  } else {
    status.textContent = "Record a bug.";
    ui("hint").textContent =
      "Reload this tab, then repeat the steps that trigger the bug.";
  }
}

function showError(reason: unknown) {
  error.textContent =
    reason instanceof Error
      ? reason.message
      : "Something went wrong. Please try again.";
  error.hidden = false;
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
    }
  };
}
ui("theme").onclick = toggleTheme;
ui("settings").onclick = () =>
  chrome.runtime.openOptionsPage().catch(showError);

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
  await command("start", { tabId: tab.id });
  await refresh();
});
button("stop", async () => {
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
  const server =
    (await chrome.storage.local.get("server")).server ??
    "http://localhost:8787";
  const response = await fetch(new URL("/api/bundles", server), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bundle),
  }).catch(() => {
    throw new Error(
      "Couldn’t reach the upload server. Check the address in Settings.",
    );
  });
  if (!response.ok)
    throw new Error(
      "Upload failed (" +
        response.status +
        "). Your recording is still available.",
    );
  const uploaded = await response.json();
  link = uploaded.shareUrl;
  ui("management-token").textContent = uploaded.deleteToken;
  ui("receipt").hidden = false;
  ui("upload").hidden = true;
  ui("copy").hidden = !link;
  status.textContent = "Recording uploaded.";
});
for (const id of ["copy", "copy-token"]) {
  const label = ui(id).textContent;
  let reset: number | undefined;
  button(id, async () => {
    await navigator.clipboard.writeText(
      id === "copy" ? link : ui("management-token").textContent!,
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
