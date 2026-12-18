import "./theme.js";
import {
  AiSummary,
  audit,
  buildEvidence,
  buildReport,
  formatAnalysis,
  migrate,
  modelName,
  networkSignal,
  responseSchema,
  triagePrompt,
} from "@reprobox/shared";

const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const key = input("key"),
  focus = el("focus") as HTMLSelectElement;
const analyze = el("analyze") as HTMLButtonElement;
const copy = el("copy") as HTMLButtonElement;
const initial = el("report").textContent;
let pending: AbortController | undefined;
let report = "",
  evidence = "",
  analysis = "";
let version = 0;

function message(id: string, text: string, error = false) {
  el(id).textContent = text;
  el(id).dataset.error = String(error);
}
function enable() {
  analyze.disabled = !evidence || !key.value.trim() || !!pending;
  copy.disabled = !report;
}
function resetAnalysis() {
  pending?.abort();
  pending = undefined;
  analysis = "";
  el("answer").replaceChildren();
  message("notice", "");
  enable();
}
function clearSource() {
  version++;
  report = evidence = "";
  el("report").textContent = initial;
  el("preview").textContent = "Choose a source first.";
  el("source").textContent = "No source selected";
  resetAnalysis();
  message("status", "No evidence loaded.");
}
function show(title: string, text: string, data: unknown) {
  report = text;
  evidence = JSON.stringify(data, null, 2);
  el("source").textContent = title;
  el("preview").textContent = evidence;
  el("report").textContent = report;
  message(
    "status",
    "Ready for local review. Check the preview before requesting AI.",
  );
  enable();
}
async function recording(read: () => Promise<unknown>) {
  clearSource();
  const current = version;
  try {
    const raw = await read();
    if (current !== version) return;
    if (
      raw &&
      typeof raw === "object" &&
      "error" in raw &&
      typeof raw.error === "string"
    ) {
      message(
        "status",
        "Stop a recording on this tab first, or open a .repro file.",
        true,
      );
      return;
    }
    const bundle = migrate(raw);
    if (audit(bundle).length) throw new Error();
    show(
      "Recorded " + new Date(bundle.meta.capturedAt).toLocaleString(),
      buildReport(bundle).text,
      buildEvidence(bundle),
    );
  } catch {
    if (current === version)
      message(
        "status",
        "Cannot open this recording. Use a valid .repro with no exposed credentials.",
        true,
      );
  }
}
el("open").onclick = () => input("file").click();
input("file").onchange = () => {
  const file = input("file").files?.[0];
  input("file").value = "";
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) {
    clearSource();
    message("status", "File exceeds 25 MB.", true);
    return;
  }
  void recording(async () => JSON.parse(await file.text()));
};
const dev = chrome.devtools;
el("latest").onclick = () =>
  recording(async () => {
    const res = await chrome.runtime.sendMessage({
      cmd: "panel-recording",
      tabId: dev?.inspectedWindow?.tabId,
    });
    return res;
  });
el("network").onclick = () => {
  clearSource();
  if (!dev?.network) {
    message(
      "status",
      "Open ReproBox inside DevTools to inspect the Network log.",
      true,
    );
    return;
  }
  const current = version;
  dev.network.getHAR((log) => {
    if (current !== version) return;
    const failures = log.entries
      .filter(
        (e) =>
          (e.response.status >= 400 || e.response.status === 0) &&
          /^https?:/.test(e.request.url),
      )
      .slice(-20)
      .map((e) => ({
        ...networkSignal(e.request.method, e.request.url, e.response.status),
        durationMs: Math.round(e.time),
      }));
    if (!failures.length) {
      message(
        "status",
        "No HTTP failures found. Reproduce the issue with DevTools open, then inspect again.",
      );
      return;
    }
    show(
      "Network snapshot · last " + failures.length + " failed requests",
      [
        "Network observations · no replay performed",
        ...failures.map(
          (f) =>
            f.method +
            " " +
            f.path +
            " → " +
            (f.status || "no response") +
            " · " +
            f.durationMs +
            " ms",
        ),
        "Check Network → Initiator for the caller, then compare the response with a successful request. A failed request may be unrelated to the reported bug.",
      ].join("\n"),
      { source: "DevTools Network snapshot", failures },
    );
  });
};
dev?.network?.onNavigated.addListener(clearSource);
el("reset").onclick = () => {
  clearSource();
  forget();
};
function forget() {
  key.value = "";
  resetAnalysis();
  message("notice", "Key cleared.");
}
el("forget").onclick = forget;
window.addEventListener("pagehide", forget);
key.oninput = resetAnalysis;
focus.onchange = resetAnalysis;
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(
      report + (analysis ? "\n\n" + analysis : ""),
    );
    message("status", "Report copied. Review before sharing.");
  } catch {
    message("status", "Select and copy the report manually.", true);
  }
};

function render(result: AiSummary) {
  analysis = formatAnalysis(result);
  const sections = [
    ["AI hypothesis · verify against your code", result.rootCauseHypothesis],
    ["Evidence", result.evidence],
    ["DevTools checks", result.suggestedChecks],
    ["Suggested fix", result.fixStrategy],
    ["Regression checks", result.verification],
  ] as const;
  for (const [title, value] of sections) {
    const heading = document.createElement("h3");
    heading.textContent = title;
    const body = document.createElement(typeof value === "string" ? "p" : "ul");
    if (typeof value === "string") body.textContent = value;
    else
      for (const point of value) {
        const li = document.createElement("li");
        li.textContent = point;
        body.append(li);
      }
    el("answer").append(heading, body);
  }
}

analyze.onclick = async () => {
  if (analyze.disabled) return;
  resetAnalysis();
  const controller = new AbortController();
  pending = controller;
  enable();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  message("notice", "Reviewing evidence…");
  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        modelName +
        ":generateContent",
      {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key.value.trim(),
        },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: triagePrompt + " Goal: " + focus.value }],
          },
          contents: [{ role: "user", parts: [{ text: evidence }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: responseSchema,
            temperature: 0,
          },
        }),
      },
    );
    if (pending !== controller) return;
    if (!response.ok) {
      const why =
        response.status === 429
          ? "Gemini quota or rate limit reached. Try again later."
          : [400, 401, 403].includes(response.status)
            ? "Check the API key, model access and project permissions."
            : "Gemini is unavailable. Retry later.";
      message("notice", "HTTP " + response.status + " · " + why, true);
      return;
    }
    const body = await response.json();
    if (pending !== controller) return;
    const value = body.candidates?.[0]?.content?.parts?.find(
      (part: { text?: string; thought?: boolean }) =>
        part.text && !part.thought,
    )?.text;
    if (typeof value !== "string" || value.includes(key.value.trim()))
      throw new Error();
    const result = AiSummary.parse(JSON.parse(value));
    render(result);
    message("notice", "Analysis complete. AI can be wrong.");
  } catch {
    if (pending === controller)
      message(
        "notice",
        controller.signal.aborted
          ? "Gemini timed out. Retry with a smaller recording."
          : "Couldn’t obtain a valid Gemini response. Check connectivity and retry.",
        true,
      );
  } finally {
    clearTimeout(timer);
    if (pending === controller) {
      pending = undefined;
      enable();
    }
  }
};
enable();
