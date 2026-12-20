import {
  ReproBundle,
  Action,
  FailureOracle,
  normalizeSignature,
  stubKey,
  audit,
  isCard,
} from "../../../packages/shared/src/index.js";
import { z } from "zod";
import { wire } from "./wire.js";
import toolbarFont from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";

const eventData = z.union([
  wire,
  z.strictObject({
    kind: z.literal("action"),
    action: Action.omit({ id: true, ts: true }),
  }),
  z.strictObject({
    kind: z.literal("snapshot"),
    url: z.string().max(2048),
    meta: ReproBundle.shape.meta.pick({
      viewport: true,
      deviceScaleFactor: true,
      userAgent: true,
      locale: true,
      timezone: true,
    }),
    initialState: ReproBundle.shape.initialState,
    document: ReproBundle.shape.document,
  }),
  z.strictObject({
    kind: z.literal("mark"),
    assertion: FailureOracle.shape.domAssertion.unwrap(),
  }),
]);
type Recorded = { at: number; data: z.infer<typeof eventData> };
type Session = {
  id: string;
  tabId: number;
  salt: number[];
  started: number;
  seed: number;
  bytes: number;
  count: number;
  redactions: Record<string, number>;
};
const db = new Promise<IDBDatabase>((resolve, reject) => {
  const open = indexedDB.open("reprobox", 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("events", { autoIncrement: true });
    open.result.createObjectStore("exports");
  };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
async function store<T>(
  name: string,
  mode: IDBTransactionMode,
  fn: (objects: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await db;
  return new Promise((resolve, reject) => {
    const tx = database.transaction(name, mode);
    const request = fn(tx.objectStore(name));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () =>
      reject(tx.error ?? new Error("Storage failure"));
  });
}
async function session(): Promise<Session | undefined> {
  return (await chrome.storage.session.get("recording")).recording;
}
async function end(s: Session) {
  await chrome.storage.session.remove("recording");
  await chrome.action.setBadgeText({ text: "" });
  await chrome.alarms.clear("recording");
  await chrome.tabs.sendMessage(s.tabId, { cmd: "ended" }).catch(() => {});
}
async function bundle(s: Session) {
  const events: Recorded[] = await store("events", "readonly", (o) =>
    o.getAll(),
  );
  const snap = events.map((e) => e.data).find((e) => e.kind === "snapshot");
  if (!snap || snap.kind !== "snapshot")
    throw new Error("Waiting for the page snapshot. Try Stop again.");
  const actions: ReproBundle["actions"] = [],
    groups = new Map<string, ReproBundle["networkStubs"][number]>(),
    unreplayable: ReproBundle["unreplayable"] = [];
  const oracle: ReproBundle["failureOracle"] = { failedRequests: [] };
  for (const { data, at } of events) {
    const last = actions.at(-1)?.id;
    if (data.kind === "action")
      actions.push({
        ...data.action,
        id: "act_" + (actions.length + 1),
        ts: Math.max(0, at - s.started),
      });
    if (data.kind === "network") {
      const key = await stubKey(data.method, data.url, data.request);
      const path = new URL(data.url).pathname;
      const group = groups.get(key) ?? {
        method: data.method,
        key,
        urlPattern: path,
        sequence: [],
      };
      group.sequence.push({
        status: data.status,
        headers: data.headers,
        body: data.body,
        bodyEncoding: data.body === null ? "omitted" : "utf8",
        latencyMs: Math.round(data.latencyMs),
        failed: data.failed,
        triggeredBy: last,
      });
      groups.set(key, group);
      if (data.status >= 400) {
        oracle.failedRequests.push({
          method: data.method,
          path,
          status: data.status,
        });
        oracle.failurePointActionId ??= last;
      }
    }
    if (data.kind === "error" && data.level !== "warn" && !oracle.signature) {
      oracle.signature = normalizeSignature(data.message).slice(0, 2048);
      oracle.failurePointActionId = last;
    }
    if (data.kind === "mark") {
      oracle.domAssertion = data.assertion;
      oracle.failurePointActionId = last;
    }
    if (
      data.kind === "websocket" ||
      data.kind === "sse" ||
      data.kind === "beacon"
    )
      unreplayable.push({ kind: data.kind, url: data.url });
  }
  if (!actions.length)
    throw new Error("Record at least one action before stopping.");
  const value = ReproBundle.parse({
    schemaVersion: "1.0.0",
    meta: {
      ...snap.meta,
      url: snap.url,
      clockSeed: s.started,
      randomSeed: s.seed,
      capturedAt: new Date(s.started).toISOString(),
      redactionCount: Object.values(s.redactions).reduce((a, b) => a + b, 0),
      authMode: "none",
    },
    initialState: snap.initialState,
    document: snap.document,
    actions,
    networkStubs: [...groups.values()],
    unreplayable,
    failureOracle: oracle,
  });
  const findings = audit(value);
  if (findings.length)
    throw new Error("Privacy audit blocked export: " + findings.join(", "));
  return value;
}
function queue<T>(work: () => Promise<T>) {
  const job = tail.then(work);
  tail = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}
let tail = Promise.resolve();
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "recording") port.onDisconnect.addListener(() => {});
});
chrome.alarms.onAlarm.addListener(() => {
  void session();
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const extensionPage =
    sender.url?.startsWith(chrome.runtime.getURL("")) ?? false;
  const run = async () => {
    const s = await session();
    const ownTab = !!s && sender.tab?.id === s.tabId;
    if (message.cmd === "hello")
      return ownTab
        ? {
            active: true,
            id: s!.id,
            salt: s!.salt,
            count: s!.count,
            started: s!.started,
            font: sender.frameId === 0 ? toolbarFont : undefined,
          }
        : { active: false };
    if (message.cmd === "event" && ownTab && message.recording === s!.id) {
      const data = eventData.parse(message.data);
      const bytes = new TextEncoder().encode(JSON.stringify(data)).length;
      if (s!.bytes + bytes > 50 * 1024 * 1024) {
        await end(s!);
        throw new Error("Recording reached the 50 MB limit");
      }
      await store("events", "readwrite", (o) =>
        o.add({ data, at: Date.now() }),
      );
      s!.bytes += bytes;
      if (data.kind === "action") s!.count++;
      s!.redactions[sender.documentId ?? String(sender.frameId)] =
        Number(message.count) || 0;
      await chrome.storage.session.set({ recording: s });
      return { ok: true };
    }
    if (!extensionPage && !(ownTab && ["stop", "cancel"].includes(message.cmd)))
      throw new Error("Unavailable");
    if (message.cmd === "start") {
      if (s) throw new Error("A recording is already in progress");
      const tab = await chrome.tabs.get(message.tabId);
      if (!tab.id || !tab.url || !/^https?:/.test(tab.url))
        throw new Error("Choose an HTTP or HTTPS tab");
      await store("events", "readwrite", (o) => o.clear());
      let started = Date.now();
      while (isCard(String(started))) {
        await new Promise((resolve) => setTimeout(resolve, 1));
        started = Date.now();
      }
      const recording: Session = {
        id: crypto.randomUUID(),
        salt: [...crypto.getRandomValues(new Uint8Array(32))],
        started,
        tabId: tab.id,
        seed: crypto.getRandomValues(new Uint32Array(1))[0],
        count: 0,
        bytes: 0,
        redactions: {},
      };
      await chrome.storage.session.set({ recording });
      await chrome.action.setBadgeText({ text: "REC" });
      await chrome.action.setBadgeBackgroundColor({ color: "#aa2030" });
      await chrome.alarms.create("recording", { periodInMinutes: 0.5 });
      await chrome.tabs.reload(tab.id);
      return { ok: true };
    }
    if (message.cmd === "stop" && s) {
      const completed = await bundle(s);
      await store("exports", "readwrite", (o) => o.put(completed, "latest"));
      await chrome.storage.session.set({
        latestSource: { tabId: s.tabId, started: s.started },
      });
      await end(s);
      await store("events", "readwrite", (o) => o.clear());
      return { ok: true };
    }
    if (message.cmd === "cancel" && s) {
      await end(s);
      await store("events", "readwrite", (o) => o.clear());
      return { ok: true };
    }
    if (message.cmd === "panel-recording") {
      const { latestSource } = await chrome.storage.session.get("latestSource");
      if (
        !latestSource ||
        latestSource.tabId !== message.tabId ||
        s?.tabId === message.tabId
      )
        throw new Error(
          "Stop a recording on this tab first, or open a .repro file.",
        );
      const latest = await store<ReproBundle | undefined>(
        "exports",
        "readonly",
        (o) => o.get("latest"),
      );
      if (!latest || latest.meta.clockSeed !== latestSource.started)
        throw new Error("The recording changed. Open your saved .repro file.");
      return latest;
    }
    if (message.cmd === "status")
      return {
        recording: !!s,
        started: s?.started,
        tabId: s?.tabId,
        bundle: await store("exports", "readonly", (o) => o.get("latest")),
      };
    throw new Error("Unknown recorder command");
  };
  // Flush before queueing Stop so in-flight content messages can finish first.
  const task = async () => {
    if (message.cmd === "stop" && extensionPage) {
      const s = await session();
      if (s)
        await chrome.tabs
          .sendMessage(s.tabId, { cmd: "flush" })
          .catch(() => {});
    }
    return queue(run);
  };
  void task().then(reply, (error) =>
    reply({ error: error instanceof Error ? error.message : String(error) }),
  );
  return true;
});
