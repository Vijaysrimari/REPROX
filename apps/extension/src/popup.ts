import type { ReproBundle } from "../../../packages/shared/src/schema.js";
const ui = (id: string) => document.getElementById(id)!;
const status = ui("status");
async function command(cmd: string, extra: object = {}) {
  const response = await chrome.runtime.sendMessage({ cmd, ...extra });
  if (response?.error) throw new Error(response.error);
  return response;
}
let bundle: ReproBundle | undefined,
  link = "";
async function refresh() {
  const data = await command("status");
  bundle = data.bundle;
  ui("start").hidden = data.recording;
  ui("stop").hidden = !data.recording;
  ui("preview").hidden = !bundle || data.recording;
  status.textContent = data.recording
    ? "Recording in the selected tab."
    : bundle
      ? "Recording ready."
      : "Record the current tab from the beginning.";
  if (bundle)
    ui("details").textContent =
      bundle.actions.length +
      " steps · " +
      bundle.networkStubs.reduce((n, s) => n + s.sequence.length, 0) +
      " requests · " +
      bundle.meta.redactionCount +
      " secrets redacted locally";
}
function button(id: string, handler: () => Promise<void>) {
  ui(id).onclick = () =>
    handler().catch((e) => (status.textContent = e.message));
}
button("start", async () => {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const requested = new URL(location.href).searchParams.get("tab");
  const tab = tabs.find(
    (t) =>
      (requested ? t.id === Number(requested) : t.active) &&
      /^https?:/.test(t.url ?? ""),
  );
  if (!tab) throw new Error("Open the site to record first.");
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
  });
  if (!response.ok) throw new Error("Upload failed (" + response.status + ")");
  const uploaded = await response.json();
  link = uploaded.shareUrl;
  ui("management-token").textContent = "Save your management (delete) token: " + uploaded.deleteToken;
  ui("copy").hidden = !link;
  status.textContent = "Uploaded";
});
button("copy", async () => {
  await navigator.clipboard.writeText(link);
});
void refresh();
