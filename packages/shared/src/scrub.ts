import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";

const sensitive =
  /pass(word)?|secret|token|api[-_]?key|auth|cookie|session|csrf|otp|pin|cvv|card|ssn/i;
const jwt = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
const provider =
  /\b(?:AKIA[0-9A-Z]{16}|sk[-_][\w-]{8,}|ghp_[\w-]{8,}|xox[baprs]-[\w-]{6,}|AIza[\w-]{20,}|AQ\.[\w-]{20,})/g;
const cards = /(?<!\d)\d(?:[ -]?\d){12,18}(?![ -]?\d)/g;
const email = /[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}/g;
const phone = /(?<!\w)(?:\+[1-9]\d{7,14}|[6-9]\d{9})(?!\w)/g;
const aadhaar = /(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/g;
const pan = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
export function isCard(input: string): boolean {
  const digits = input.replace(/[ -]/g, "");
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2) digit = digit * 2 - (digit > 4 ? 9 : 0);
    sum += digit;
  }
  return sum % 10 === 0;
}

function markedJwt(value: string): boolean {
  try {
    return (
      JSON.parse(
        atob(value.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      ).rb === 1
    );
  } catch {
    return false;
  }
}

export function audit(input: unknown): string[] {
  const hits = new Set<string>();
  function visit(value: unknown): void {
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        visit(key);
        visit(item);
      }
      return;
    }
    if (typeof value !== "string" && typeof value !== "number") return;
    const raw = String(value);
    for (const text of new Set([raw, decode(raw)])) {
      if (Array.from(text.matchAll(cards), (match) => match[0]).some(isCard))
        hits.add("card");
      if (
        Array.from(text.matchAll(jwt), (match) => match[0]).some(
          (item) => !markedJwt(item),
        )
      )
        hits.add("jwt");
      if (Array.from(text.matchAll(provider)).length) hits.add("provider key");
    }
  }
  visit(input);
  return [...hits];
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

type Shape<T> = T extends string | number
  ? string | T
  : T extends object
    ? { [K in keyof T]: Shape<T[K]> }
    : T;
export function createScrubber(
  salt = crypto.getRandomValues(new Uint8Array(32)),
) {
  const fingerprints = new Set<string>();
  const replacements = new Set<string>();
  const encoder = new TextEncoder();
  function mask(raw: string): string {
    if (!raw || replacements.has(raw)) return raw;
    const digest = hmac(sha256, salt, encoder.encode(raw));
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join(
      "",
    );
    const shaped = Array.from(raw, (char, i) => {
      const alphabet = /[A-Z]/.test(char)
        ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        : /[a-z]/.test(char)
          ? "abcdefghijklmnopqrstuvwxyz"
          : /\d/.test(char)
            ? "0123456789"
            : "";
      return alphabet
        ? alphabet[
            (alphabet.indexOf(char) +
              1 +
              (digest[i % 32] % (alphabet.length - 1))) %
              alphabet.length
          ]
        : char;
    }).join("");
    let result = shaped;
    if (isCard(raw)) result = "[card:" + hex.slice(0, 12) + "]";
    else if (raw.includes("@"))
      result = "u" + hex.slice(0, 8) + "@example.test";
    else if (/^eyJ[\w-]+\.[\w-]+\./.test(raw)) {
      const [header, payload, signature] = raw.split(".");
      const marker = btoa('{"rb":1}').replace(/=+$/, "");
      result =
        header.replace(/./g, "x") +
        "." +
        marker +
        "." +
        shaped.slice(-signature.length || shaped.length);
      if (payload.length >= marker.length) {
        const bytes = Math.floor((payload.length * 3) / 4);
        const padded = btoa('{"rb":1}'.padEnd(bytes, " ")).replace(/=+$/, "");
        result =
          "eyJ" +
          shaped.slice(3, header.length) +
          "." +
          padded +
          "." +
          (signature ? shaped.slice(-signature.length) : "");
      }
    }
    if (result === raw || isCard(result))
      result = "[redacted:" + hex.slice(0, 12) + "]";
    replacements.add(result);
    fingerprints.add(hex);
    return result;
  }

  function text(value: string): string {
    if (replacements.has(value)) return value;
    let out = value;
    if (/^https?:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        if (url.password) url.password = mask(decode(url.password));
        if (url.username) url.username = mask(decode(url.username));
        const params = Array.from(url.searchParams.entries());
        url.search = "";
        for (const [key, item] of params)
          url.searchParams.append(
            key,
            sensitive.test(key) ? mask(item) : patterns(item),
          );
        url.pathname = url.pathname
          .split("/")
          .map((segment) =>
            encodeURIComponent(
              /^[\w-]{32,}$/.test(decode(segment))
                ? mask(decode(segment))
                : patterns(decode(segment)),
            ),
          )
          .join("/");
        out = url.href;
      } catch {
        /* Plain text can begin with an incomplete URL. */
      }
    }
    if (/^\s*[[{]/.test(out)) {
      try {
        return JSON.stringify(walk(JSON.parse(out)));
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
      }
    }
    out = out
      .replace(/<(input|meta)\b[^>]*>/gi, (tag) => {
        const meta = /^<meta/i.test(tag);
        if (meta && !/csrf|token|secret/i.test(tag)) return tag;
        return tag.replace(
          /\b(value|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
          (_, name, a, b, c) => name + '="' + mask(a ?? b ?? c) + '"',
        );
      })
      .replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (tag, attrs, body) =>
        /^\s*[[{]/.test(body)
          ? "<script" + attrs + ">" + text(body) + "</script>"
          : tag,
      );
    return patterns(out);
  }

  function patterns(value: string): string {
    return value
      .replace(
        /(Bearer\s+)([^\s"'<>]+)/gi,
        (_, prefix, token) => prefix + mask(token),
      )
      .replace(jwt, mask)
      .replace(provider, mask)
      .replace(cards, (candidate) =>
        isCard(candidate) ? mask(candidate) : candidate,
      )
      .replace(email, mask)
      .replace(phone, mask)
      .replace(aadhaar, mask)
      .replace(pan, mask);
  }

  function walk(value: unknown, protectedValue = false): unknown {
    if (
      protectedValue &&
      (typeof value === "string" || typeof value === "number")
    )
      return mask(String(value));
    if (typeof value === "string") return text(value);
    if (typeof value === "number" && isCard(String(value)))
      return mask(String(value));
    if (Array.isArray(value))
      return value.map((item) => walk(item, protectedValue));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          if (
            /^(authorization|proxy-authorization)$/i.test(key) &&
            typeof item === "string" &&
            /^Bearer\s+/i.test(item)
          )
            return [key, patterns(item)];
          return [text(key), walk(item, protectedValue || sensitive.test(key))];
        }),
      );
    return value;
  }
  return {
    scrub<T>(value: T): Shape<T> {
      return walk(value) as Shape<T>;
    },
    input(value: string, type: string, autocomplete: string) {
      return type === "password" ||
        /(?:cc-|one-time-code|current-password)/i.test(autocomplete)
        ? mask(value)
        : text(value);
    },
    get redactionCount() {
      return fingerprints.size;
    },
  };
}
