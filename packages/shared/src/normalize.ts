const volatile = new Set([
  "_",
  "_t",
  "t",
  "ts",
  "timestamp",
  "nonce",
  "cb",
  "cachebust",
  "rand",
]);

export function normalizeUrl(input: string): string {
  const url = new URL(input);
  for (const key of Array.from(url.searchParams.keys())) {
    if (volatile.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.hash = "";
  return url.href;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  if (typeof value === "string")
    return value
      .replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, "<uuid>")
      .replace(
        /\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/gi,
        "<time>",
      );
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1e12 &&
    value < 1e13
  )
    return "<epoch-ms>";
  return value;
}

export async function normalizeBody(body: string): Promise<string> {
  let content = body;
  try {
    const parsed = JSON.parse(body);
    const graph =
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.operationName === "string";
    content = JSON.stringify(
      canonical(
        graph
          ? {
              operationName: parsed.operationName,
              variables: parsed.variables ?? {},
            }
          : parsed,
      ),
    );
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  return Array.from(new Uint8Array(digest, 0, 6), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function stubKey(
  method: string,
  url: string,
  body?: string | null,
): Promise<string> {
  const { pathname, search } = new URL(normalizeUrl(url));
  const suffix = body ? "#" + (await normalizeBody(body)) : "";
  return method.toUpperCase() + " " + pathname + search + suffix;
}

export function normalizeSignature(message: string): string {
  return message
    .replace(/https?:\/\/[^\s)]+/gi, "")
    .replace(/(?:[\w./\\-]+\.(?:m?js|tsx?|jsx)):\d+(?::\d+)?/gi, "")
    .replace(/\.[\da-f]{6,}(?=\.m?js\b)/gi, "")
    .replace(/\b(?:0x[\da-f]+|\d+)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
