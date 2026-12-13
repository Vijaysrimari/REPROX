import styles from "./toolbar.css?inline";

type ToolbarOptions = {
  count: number;
  started: number;
  font: string;
  signal: AbortSignal;
  finish: (command: "stop" | "cancel") => Promise<void>;
};

function icon(path: string) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS(svg.namespaceURI, "path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}

function button(label: string, path: string, className: string) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.title = label;
  el.setAttribute("aria-label", label);
  el.append(icon(path));
  return el;
}

function movable(host: HTMLElement, grip: HTMLElement, signal: AbortSignal) {
  function place(x: number, y: number) {
    const left = Math.max(4, Math.min(x, innerWidth - host.offsetWidth - 4));
    const top = Math.max(4, Math.min(y, innerHeight - host.offsetHeight - 4));
    host.style.setProperty(
      "--rb-position",
      top + "px auto auto " + left + "px",
      "important",
    );
    host.style.setProperty("--rb-margin", "0", "important");
  }
  let dx = 0,
    dy = 0;
  grip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const rect = host.getBoundingClientRect();
    dx = e.clientX - rect.left;
    dy = e.clientY - rect.top;
    grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove = (e) => {
    if (grip.hasPointerCapture(e.pointerId))
      place(e.clientX - dx, e.clientY - dy);
  };
  grip.onclick = (e) => {
    if (e.detail === 0) {
      const rect = host.getBoundingClientRect();
      place(
        rect.left,
        rect.top > innerHeight / 2 ? 14 : innerHeight - host.offsetHeight - 14,
      );
    }
  };
  window.addEventListener(
    "resize",
    () => {
      if (host.style.getPropertyValue("--rb-position")) {
        const rect = host.getBoundingClientRect();
        place(rect.left, rect.top);
      }
    },
    { signal },
  );
}

export function mountToolbar({
  count,
  started,
  font,
  signal,
  finish,
}: ToolbarOptions) {
  const host = document.createElement("aside");
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles);
  root.adoptedStyleSheets = [sheet];
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "ReproBox recording controls");
  const grip = button(
    "Move recording toolbar",
    "M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1",
    "grip",
  );
  grip.title = "Drag to move · Enter to switch edges";
  const logo = icon("m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10");
  logo.classList.add("logo");
  const info = document.createElement("div");
  info.className = "info";
  info.title = "Recording";
  const time = document.createElement("time");
  time.setAttribute("aria-label", "Recording time");
  const counter = document.createElement("span");
  info.append(time, counter);
  const mark = button(
    "Mark as wrong",
    "M4 11V4h7M4 15v5h4M15 4h5v4M10 10l4 11 2-5 5-2Z",
    "mark",
  );
  const caption = document.createElement("span");
  caption.textContent = "Mark as wrong";
  mark.append(caption);
  mark.setAttribute("aria-pressed", "false");
  const stop = button("Stop recording", "M6 6h12v12H6Z", "stop");
  stop.append("Stop");
  const cancel = button("Cancel recording", "m6 6 12 12M18 6 6 18", "cancel");
  bar.append(grip, logo, info, mark, stop, cancel);
  const note = document.createElement("div");
  note.className = "note";
  note.setAttribute("role", "status");
  const highlight = document.createElement("div");
  highlight.className = "highlight";
  highlight.hidden = true;
  root.append(bar, note, highlight);
  document.documentElement.append(host);
  movable(host, grip, signal);

  const face = new FontFace("ReproBoxInter", 'url("' + font + '")', {
    weight: "100 900",
  });
  void face
    .load()
    .then(() => {
      if (!signal.aborted) document.fonts.add(face);
    })
    .catch(() => {
      /* System font fallback. */
    });
  const key = "reprobox.theme";
  function theme(value: unknown) {
    host.classList.toggle(
      "dark",
      value === "dark" ||
        (!value && matchMedia("(prefers-color-scheme: dark)").matches),
    );
  }
  const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
    if (changes[key]) theme(changes[key].newValue);
  };
  chrome.storage.local.onChanged.addListener(changed);
  void chrome.storage.local.get(key).then((data) => theme(data[key]));
  function update(n: number) {
    counter.textContent = n + " " + (n === 1 ? "step" : "steps");
  }
  function tick() {
    const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
    time.textContent = [Math.floor(seconds / 60), seconds % 60]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
  }
  update(count);
  tick();
  const clock = window.setInterval(tick, 1000);
  let dismiss: number | undefined;
  function notify(text: string, delay = 0) {
    clearTimeout(dismiss);
    note.textContent = text;
    note.classList.toggle("below", host.getBoundingClientRect().top < 90);
    if (delay)
      dismiss = window.setTimeout(() => {
        note.textContent = "";
      }, delay);
  }
  const picking = () => mark.getAttribute("aria-pressed") === "true";
  const contains = (e: Event) => e.composedPath().includes(host);
  function select(on: boolean) {
    highlight.hidden = true;
    mark.setAttribute("aria-pressed", String(on));
    caption.textContent = on ? "Selecting…" : "Mark as wrong";
    notify(on ? "Click the incorrect element · Esc to exit" : "");
  }
  mark.onclick = () => select(!picking());
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isTrusted && picking() && e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        select(false);
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    "pointermove",
    (e) => {
      if (!picking()) return;
      const target = e.composedPath()[0];
      highlight.hidden = contains(e) || !(target instanceof Element);
      if (highlight.hidden || !(target instanceof Element)) return;
      const rect = target.getBoundingClientRect();
      Object.assign(highlight.style, {
        left: rect.left + "px",
        top: rect.top + "px",
        width: rect.width + "px",
        height: rect.height + "px",
      });
    },
    { capture: true, signal },
  );
  async function complete(cmd: "stop" | "cancel") {
    select(false);
    for (const control of [mark, stop, cancel]) control.disabled = true;
    try {
      await finish(cmd);
    } catch (error) {
      for (const control of [mark, stop, cancel]) control.disabled = false;
      notify(
        error instanceof Error ? error.message : "Unable to finish recording.",
        4500,
      );
    }
  }
  stop.onclick = () => void complete("stop");
  cancel.onclick = () => void complete("cancel");
  signal.addEventListener(
    "abort",
    () => {
      clearInterval(clock);
      clearTimeout(dismiss);
      chrome.storage.local.onChanged.removeListener(changed);
      document.fonts.delete(face);
      host.remove();
    },
    { once: true },
  );
  return {
    contains,
    update,
    picking,
    marked() {
      select(false);
      notify("Marked as wrong", 1800);
    },
  };
}
