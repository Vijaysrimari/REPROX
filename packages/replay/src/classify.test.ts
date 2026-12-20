import { expect, test } from "vitest";
import { classify } from "./classify.js";
import type { Observation } from "./types.js";
const hit: Observation = { hit: true, partial: true, blank: false },
  miss: Observation = { hit: false, partial: false, blank: false };
test("requires consistent hits for reproduction", () => {
  expect(classify("reproduce", [hit, hit, hit])).toBe("REPRODUCED");
  expect(classify("reproduce", [miss, hit, hit])).toBe("FLAKY");
  expect(classify("reproduce", [miss, miss, miss])).toBe("NOT_REPRODUCED");
});
test("verification requires three complete healthy observations", () => {
  expect(classify("verify-stubbed", [miss, miss, miss])).toBe("VERIFIED_FIXED");
  for (const runs of [
    [miss],
    [hit, miss, miss],
    [{ ...miss, partial: true }, miss, miss],
    [{ ...miss, blank: true }, miss, miss],
  ])
    expect(classify("verify-live", runs)).toBe("PARTIAL_FIX");
});
test.each([
  "INFRA_ERROR",
  "LOCATOR_DRIFT",
  "AUTH_REQUIRED",
  "UNSUPPORTED_FRAME",
] as const)("propagates %s", (issue) =>
  expect(classify("verify-stubbed", [miss, { ...miss, issue }, miss])).toBe(
    issue,
  ),
);
