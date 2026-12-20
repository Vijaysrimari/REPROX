import { expect, test } from "vitest";
import { sequencer } from "./stubs.js";

test("FIFO, exhausted sequence, path fallback and misses stay observable", async () => {
  const base = {
    status: 200,
    headers: {},
    bodyEncoding: "utf8" as const,
    latencyMs: 1,
  };
  const q = sequencer([
    {
      key: "GET /stock",
      urlPattern: "/stock",
      method: "GET",
      sequence: [
        { ...base, body: "one" },
        { ...base, body: "two" },
      ],
    },
  ]);
  const call = (url: string) => q.take("GET", "https://demo.test" + url, null);
  expect((await call("/stock"))?.body).toBe("one");
  expect((await call("/stock?x=1"))?.body).toBe("two");
  expect((await call("/stock"))?.body).toBe("two");
  expect(await call("/absent")).toBeUndefined();
  expect(q.warnings).toHaveLength(2);
  expect(q.consumed.map((e) => e.index)).toEqual([0, 1, 1]);
});

test("matches POST bodies with normalized UUIDs, timestamps, and reordered keys", async () => {
  const base = {
    status: 500,
    headers: {},
    bodyEncoding: "utf8" as const,
    latencyMs: 5,
  };
  const { stubKey } = await import("../../shared/src/index.js");
  const key = await stubKey(
    "POST",
    "https://demo.test/api/coupons/apply?_t=100",
    JSON.stringify({
      code: "EXPIRED",
      id: "11111111-1111-4111-8111-111111111111",
      timestamp: "2026-12-12T00:00:00.000Z",
    }),
  );
  const q = sequencer([
    {
      key,
      urlPattern: "/api/coupons/apply",
      method: "POST",
      sequence: [{ ...base, body: '{"error":"NullDiscountCalculation"}' }],
    },
  ]);
  const hit = await q.take(
    "POST",
    "https://demo.test/api/coupons/apply?_t=999",
    JSON.stringify({
      timestamp: "2027-01-01T12:00:00.000Z",
      id: "22222222-2222-4222-8222-222222222222",
      code: "EXPIRED",
    }),
  );
  expect(hit?.status).toBe(500);
  expect(q.warnings).toEqual([]);
});
