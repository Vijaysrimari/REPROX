import type { ReproBundle } from "../../shared/src/index.js";

interface Environment {
  seed: number;
  origin: string;
  state: ReproBundle["initialState"];
}

export function buildInitScript({ seed, origin, state }: Environment): string {
  const payload = JSON.stringify({ seed, origin, state });
  return `(() => {
  const { seed, origin, state } = ${payload};
  let n = seed;
  const random = () => {
    n += 0x6d2b79f5;
    let t = Math.imul(n ^ (n >>> 15), n | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = random;
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: () =>
      "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const b = Math.floor(random() * 16);
        return (c === "x" ? b : (b & 3) | 8).toString(16);
      }),
  });
  if (location.origin === origin) {
    for (const [k, v] of Object.entries(state.localStorage)) {
      if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    }
    for (const [k, v] of Object.entries(state.sessionStorage)) {
      if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v);
    }
  }
  const injectStyle = () => {
    const el = document.createElement("style");
    el.textContent =
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
    document.documentElement.append(el);
  };
  if (document.documentElement) injectStyle();
  else document.addEventListener("DOMContentLoaded", injectStyle, { once: true });
})();`;
}
