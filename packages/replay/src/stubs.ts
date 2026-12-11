import { stubKey, type ReproBundle } from "../../shared/src/index.js";

export function sequencer(stubs: ReproBundle["networkStubs"]) {
  const entries = new Map(stubs.map((s) => [s.key, s]));
  const positions = new Map<string, number>();
  const consumed: { key: string; index: number }[] = [];
  const warnings: string[] = [];

  async function take(method: string, url: string, body: string | null) {
    const key = await stubKey(method, url, body);
    let stub = entries.get(key);
    if (!stub) {
      const pathname = new URL(url).pathname;
      stub = stubs.find(
        (s) =>
          s.method.toUpperCase() === method.toUpperCase() &&
          s.urlPattern === pathname,
      );
      if (stub) warnings.push("Matched by path: " + key);
    }
    if (!stub) return undefined;

    const count = positions.get(stub.key) ?? 0;
    const index = Math.min(count, stub.sequence.length - 1);
    if (count > index) warnings.push("Repeated final response: " + stub.key);
    positions.set(stub.key, count + 1);
    consumed.push({ key: stub.key, index });
    return stub.sequence[index];
  }

  return { take, consumed, warnings };
}
