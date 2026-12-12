import { boundedText } from "./bounded.js";
import type { Wire } from "./wire.js";
import { seal } from "./bridge.js";

import { pairWorlds } from "./channel.js";

const channel = pairWorlds();
install();
function install() {
  let enabled: boolean | undefined;
  let key: Uint8Array | undefined;
  const buffered: Wire[] = [];
  let bufferedBytes = 0;
  function emit(event: Wire) {
    if (enabled === false) return;
    if (enabled && key) {
      document.dispatchEvent(
        new CustomEvent("reprobox:data", { detail: seal(key, event) }),
      );
      return;
    }
    const size = JSON.stringify(event).length * 2;
    if (buffered.length < 128 && size + bufferedBytes <= 2 * 1024 * 1024) {
      buffered.push(event);
      bufferedBytes += size;
    }
  }
  function stop() {
    enabled = false;
    key = undefined;
    buffered.length = 0;
    bufferedBytes = 0;
  }
  channel.addEventListener("reprobox:state", (event) => {
    if (channel.isConnected) return;
    const detail = (event as CustomEvent).detail;
    if (detail === "off") {
      stop();
      return;
    }
    if (enabled !== undefined || typeof detail !== "string") return;
    const decoded = atob(detail);
    if (decoded.length !== 32) return;
    key = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
    enabled = true;
    for (const item of buffered.splice(0)) emit(item);
    bufferedBytes = 0;
  });
  channel.dispatchEvent(new Event("reprobox:ready"));
  setTimeout(() => {
    if (enabled === undefined) stop();
  }, 1500);
  const originalFetch = window.fetch;
  const textType = /json|text\/|xml|javascript/i;
  async function bounded(response: Response) {
    const type = response.headers.get("content-type") ?? "";
    if (
      !textType.test(type) ||
      type.includes("text/event-stream") ||
      Number(response.headers.get("content-length")) > 524288 ||
      !response.body
    )
      return null;
    return boundedText(response.body, 524288);
  }
  window.fetch = async function (input, init) {
    if (enabled === false) return originalFetch.call(this, input, init);
    const url =
      input instanceof Request
        ? input.url
        : new URL(String(input), location.href).href;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const payload = init?.body;
    const requestBody: Promise<string | null> =
      input instanceof Request && !payload && input.body && !input.bodyUsed
        ? boundedText(input.clone().body, 262144).catch(() => null)
        : Promise.resolve(
            typeof payload === "string"
              ? payload.length <= 262144
                ? payload
                : null
              : payload instanceof URLSearchParams
                ? payload.toString().slice(0, 262144)
                : payload instanceof FormData
                  ? JSON.stringify([...payload.keys()]).slice(0, 262144)
                  : null,
          );
    const requestHeaders = Object.fromEntries(
      new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : {}),
      ),
    );
    const started = performance.now();
    let res: Response;
    try {
      res = await originalFetch.call(this, input, init);
    } catch (error) {
      emit({
        kind: "network",
        method,
        url,
        request: await requestBody,
        requestHeaders,
        status: 0,
        headers: {},
        body: null,
        latencyMs: performance.now() - started,
        failed: true,
      });
      throw error;
    }
    const latencyMs = performance.now() - started;
    {
      const headers = Object.fromEntries(res.headers);
      void Promise.all([bounded(res.clone()), requestBody])
        .then(([body, request]) =>
          emit({
            kind: "network",
            method,
            url,
            request,
            requestHeaders,
            status: res.status,
            headers,
            body,
            latencyMs,
            failed: false,
          }),
        )
        .catch(() => {});
    }
    return res;
  };
  const xhrState = new WeakMap<
    XMLHttpRequest,
    { method: string; url: string; requestHeaders: Record<string, string> }
  >();
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (
    ...args: [
      string,
      string | URL,
      boolean?,
      (string | null)?,
      (string | null)?,
    ]
  ) {
    xhrState.set(this, {
      method: args[0],
      requestHeaders: Object.create(null),
      url: new URL(args[1], location.href).href,
    });
    return Reflect.apply(open, this, args);
  };
  const originalHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    originalHeader.call(this, name, value);
    const state = xhrState.get(this);
    if (state) state.requestHeaders[name.toLowerCase()] = value;
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    const meta = xhrState.get(this);
    if (enabled !== false && meta) {
      const start = performance.now();
      this.addEventListener(
        "loadend",
        () => {
          const type = this.getResponseHeader("Content-Type") ?? "";
          let data: string | null = null;
          if (this.responseType === "json")
            data = JSON.stringify(this.response) ?? null;
          else if (
            textType.test(type) &&
            (this.responseType === "" || this.responseType === "text")
          )
            data = this.responseText;
          emit({
            kind: "network",
            ...meta,
            request: typeof body === "string" ? body.slice(0, 262144) : null,
            status: this.status,
            headers: { "content-type": type },
            body: data && data.length > 524288 ? null : data,
            latencyMs: performance.now() - start,
            failed: this.status === 0,
          });
        },
        { once: true },
      );
    }
    return send.call(this, body);
  };
  function report(reason: unknown, level: "error" | "warn" = "error") {
    if (enabled !== false)
      emit({
        kind: "error",
        level,
        message: (reason instanceof Error
          ? (reason.stack ?? reason.message)
          : String(reason)
        ).slice(0, 8192),
      });
  }
  addEventListener("error", (event) => report(event.error ?? event.message));
  addEventListener("unhandledrejection", (event) => report(event.reason));
  for (const level of ["error", "warn"] as const) {
    const original = console[level];
    console[level] = (...args: unknown[]) => {
      report(
        args
          .map((a) => {
            if (a instanceof Error) return a.stack ?? a.message;
            if (a && typeof a === "object") {
              try {
                return JSON.stringify(a);
              } catch {
                return String(a);
              }
            }
            return String(a);
          })
          .join(" "),
        level,
      );
      original.apply(console, args);
    };
  }
  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method];
    history[method] = function (...args: Parameters<typeof original>) {
      original.apply(this, args);
      emit({ kind: "navigate", url: location.href });
    };
  }
  addEventListener("popstate", () =>
    emit({ kind: "navigate", url: location.href }),
  );
  window.WebSocket = new Proxy(WebSocket, {
    construct(target, args, newTarget) {
      emit({ kind: "websocket", url: String(args[0]) });
      return Reflect.construct(target, args, newTarget);
    },
  });
  window.EventSource = new Proxy(EventSource, {
    construct(target, args, newTarget) {
      emit({ kind: "sse", url: String(args[0]) });
      return Reflect.construct(target, args, newTarget);
    },
  });
  const beacon = navigator.sendBeacon.bind(navigator);
  navigator.sendBeacon = (url, data) => {
    emit({ kind: "beacon", url: String(url) });
    return beacon(url, data);
  };
}
