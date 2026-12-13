import { pairWorlds } from "./channel.js";
import { boundedText } from "./bounded.js";
import { openEvent } from "./bridge.js";
import { identify } from "./locators.js";
import { wire } from "./wire.js";
import { createScrubber } from "../../../packages/shared/src/scrub.js";
type Recorder = ReturnType<typeof createScrubber>;
type Choice =
  | "click"
  | "dblclick"
  | "fill"
  | "press"
  | "check"
  | "select"
  | "navigate";
const send = (message: object) => chrome.runtime.sendMessage(message);
const channel = pairWorlds();
async function attach() {
  const session = await send({ cmd: "hello" });
  const state = (detail: string) => {
    const signal = () => {
      if (!channel.isConnected)
        channel.dispatchEvent(new CustomEvent("reprobox:state", { detail }));
    };
    channel.addEventListener("reprobox:ready", signal, { once: true });
    signal();
  };
  if (!session?.active) {
    state("off");
    return;
  }
  const scrub = createScrubber(new Uint8Array(session.salt));
  const lifetime = new AbortController(),
    options = { capture: true, signal: lifetime.signal };
  const port = chrome.runtime.connect({ name: "recording" });
  let active = true,
    count = session.count ?? 0,
    picking = false;
  let host: HTMLElement | undefined, counter: HTMLElement | undefined;
  let highlight: HTMLElement | undefined;
  const bridgeKey = crypto.getRandomValues(new Uint8Array(32));
  const pending = new Set<Promise<unknown>>();
  function record(data: unknown) {
    if (!active) return;
    const task = send({
      cmd: "event",
      recording: session.id,
      at: Date.now(),
      data,
      count: scrub.redactionCount,
    }).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  function action(type: Choice, el: Element, extra: object = {}) {
    const descriptor = identify(el);
    const frame = { chain: [] as string[], supported: true };
    let frameWindow: Window = window;
    try {
      while (frameWindow !== frameWindow.top) {
        const item = frameWindow.frameElement;
        if (!item) {
          frame.supported = false;
          break;
        }
        const segments: string[] = [];
        let element: Element | null = item;
        while (element) {
          const tag = element.localName;
          const parent: Element | null = element.parentElement;
          const peers = parent ? Array.from(parent.children).filter(child => child.localName === tag) : [element];
          segments.unshift(tag + ":nth-of-type(" + (peers.indexOf(element) + 1) + ")");
          element = parent;
        }
        frame.chain.unshift(segments.join(" > "));
        frameWindow = frameWindow.parent;
      }
    } catch {
      frame.supported = false;
    }
    const shadowPath: string[] = [];
    let root = el.getRootNode();
    while (root instanceof ShadowRoot) {
      shadowPath.unshift(root.host.tagName.toLowerCase());
      root = root.host.getRootNode();
    }
    record({
      kind: "action",
      action: scrub.scrub({ type, ...descriptor, ...extra, frame, shadowPath }),
    });
    if (counter) counter.textContent = String(++count) + " steps";
  }
  let input: HTMLInputElement | HTMLTextAreaElement | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    if (!input) return;
    const el = input;
    input = undefined;
    const value = scrub.input(el.value, el.type, el.autocomplete);
    action("fill", el, { value, secret: value !== el.value });
  }
  function end() {
    active = false;
    clearTimeout(timer);
    lifetime.abort();
    state("off");
    host?.remove();
    port.disconnect();
  }
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (!active) return;
    if (message.cmd === "flush") {
      flush();
      Promise.all([...pending]).then(() => reply(true));
      return true;
    }
    if (message.cmd === "ended") {
      end();
      reply(true);
    }
  });
  document.addEventListener(
    "reprobox:data",
    (event) => {
      const detail = (event as CustomEvent).detail;
      if (typeof detail !== "string" || detail.length > 2200000) return;
      let raw;
      try {
        raw = openEvent(bridgeKey, detail);
      } catch {
        return;
      }
      const res = wire.safeParse(raw);
      if (!res.success) return;
      if (res.data.kind === "navigate") {
        flush();
        action("navigate", document.documentElement, { url: res.data.url });
        return;
      }
      record(scrub.scrub(res.data));
    },
    options,
  );
  state(btoa(String.fromCharCode(...bridgeKey)));
  const inside = (e: Event) =>
    e.isTrusted && (!host || !e.composedPath().includes(host));
  for (const event of [
    "click",
    "dblclick",
    "input",
    "change",
    "blur",
    "submit",
    "keydown",
  ]) {
    document.addEventListener(
      event,
      (e) => {
        if (!inside(e)) return;
        const el = e.composedPath()[0];
        if (!(el instanceof Element)) return;
        if (event === "click" && picking) {
          highlight?.remove();
          e.preventDefault();
          e.stopImmediatePropagation();
          picking = false;
          const observedText = (el.textContent ?? "").trim().slice(0, 2048);
          record({
            kind: "mark",
            assertion: scrub.scrub({
              locators: identify(el).locators,
              kind: observedText ? "badText" : "blank",
              observedText,
            }),
          });
          return;
        }
        if (
          event === "input" &&
          (el instanceof HTMLInputElement ||
            el instanceof HTMLTextAreaElement) &&
          !["checkbox", "radio", "file"].includes(el.type)
        ) {
          if (input && input !== el) flush();
          input = el;
          clearTimeout(timer);
          timer = setTimeout(flush, 350);
          return;
        }
        flush();
        if (event === "change" && el instanceof HTMLSelectElement)
          action("select", el, { value: el.value });
        if (
          event === "change" &&
          el instanceof HTMLInputElement &&
          ["checkbox", "radio"].includes(el.type)
        )
          action("check", el, { value: String(el.checked) });
        if (
          event === "keydown" &&
          e instanceof KeyboardEvent &&
          ["Enter", "Escape", "Tab"].includes(e.key)
        )
          action("press", el, { key: e.key });
        if (event === "click" || event === "dblclick") {
          const target =
            el.closest("a,button,input,select,[role=button],label,summary") ??
            el;
          action(event, target);
        }
      },
      options,
    );
  }
  if (window === window.top) {
    const show = () => {
      host = document.createElement("aside");
      host.style.cssText =
        "position:fixed;top:12px;right:12px;z-index:2147483647";
      const root = host.attachShadow({ mode: "closed" }),
        box = document.createElement("div");
      box.style.cssText =
        "font:14px system-ui;background:#fff;color:#342d2d;padding:10px;border:2px solid #a52030;border-radius:8px;display:flex;align-items:center;gap:8px";
      const badge = document.createElement("strong");
      badge.textContent = "● REC";
      badge.style.color = "#aa2030";
      counter = document.createElement("span");
      counter.textContent = count + " steps";
      box.append(badge, counter);
      for (const [name, handler] of [
        [
          "Mark as wrong",
          () => {
            picking = true;
          },
        ],
        [
          "Stop",
          async () => {
            flush();
            await Promise.all([...pending]);
            const res = await send({ cmd: "stop" });
            if (res?.error && counter) counter.textContent = res.error;
          },
        ],
        ["Cancel", () => send({ cmd: "cancel" })],
      ] as const) {
        const button = document.createElement("button");
        button.textContent = name;
        button.onclick = handler;
        box.append(button);
      }
      root.append(box);
      document.documentElement.append(host);
      document.addEventListener(
        "pointermove",
        (e) => {
          if (!picking || !inside(e)) return;
          const element = e.composedPath()[0];
          if (!(element instanceof Element)) return;
          if (!highlight) {
            highlight = document.createElement("div");
            highlight.style.cssText =
              "position:fixed;pointer-events:none;outline:2px solid #aa2030;z-index:2147483646";
            root.append(highlight);
          }
          const rect = element.getBoundingClientRect();
          Object.assign(highlight.style, {
            left: rect.left + "px",
            top: rect.top + "px",
            width: rect.width + "px",
            height: rect.height + "px",
          });
        },
        options,
      );
    };
    if (document.documentElement) show();
    else document.addEventListener("DOMContentLoaded", show, { once: true });
    const snapshot = async (r: Recorder) => {
      let html: string | null = null;
      try {
        const response = await fetch(location.href, { credentials: "include" });
        if (Number(response.headers.get("content-length")) <= 1048576) {
          const source = await boundedText(response.body, 1048576);
          if (source !== null) html = r.scrub(source);
        }
      } catch {
        /* Snapshot optional. */
      }
      const url = r.scrub(location.href);
      record({
        kind: "snapshot",
        url,
        meta: {
          viewport: { width: innerWidth, height: innerHeight },
          deviceScaleFactor: devicePixelRatio,
          userAgent: navigator.userAgent,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        initialState: {
          localStorage: r.scrub({ ...localStorage }),
          sessionStorage: r.scrub({ ...sessionStorage }),
          cookieNames: document.cookie
            .split(";")
            .map((c) => c.split("=")[0].trim())
            .filter(Boolean),
        },
        document: {
          url,
          htmlSnapshot: html,
          ssrHint:
            !!html && /__NEXT_DATA__|__NUXT__|__INITIAL_STATE__/.test(html),
        },
      });
    };
    void snapshot(scrub);
  }
}
void attach().catch(() =>
  channel.dispatchEvent(new CustomEvent("reprobox:state", { detail: "off" })),
);
