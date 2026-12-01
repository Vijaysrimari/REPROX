export const FALLBACK_SERVER = "http://localhost:8787";

function validOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

export async function getDefaultServer(): Promise<string> {
  try {
    const res = await fetch(chrome.runtime.getURL("defaults.json"));
    if (!res.ok) return FALLBACK_SERVER;
    const data = (await res.json()) as { server?: unknown };
    return validOrigin(data.server) ?? FALLBACK_SERVER;
  } catch {
    return FALLBACK_SERVER;
  }
}

export async function getServerUrl(): Promise<string> {
  const saved = (await chrome.storage.local.get("server")).server;
  return validOrigin(saved) ?? (await getDefaultServer());
}
