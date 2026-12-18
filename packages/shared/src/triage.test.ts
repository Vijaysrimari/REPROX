import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { ReproBundle } from "./schema.js";
import {
  buildReport,
  buildEvidence,
  AiSummary,
  networkSignal,
} from "./triage.js";

function fixture(name = "checkout") {
  return ReproBundle.parse(
    JSON.parse(
      readFileSync(
        new URL("../../../fixtures/golden/" + name + ".repro", import.meta.url),
        "utf8",
      ),
    ),
  );
}

describe("developer handoff", () => {
  test("keeps diagnostic hints without transmitting typed strings or secret input shapes", () => {
    const b = fixture();
    const field = b.actions.find((a) => a.type === "fill")!;
    field.value = "0123456";
    field.secret = false;
    expect(buildReport(b).text).toContain("leading zeros");
    expect(JSON.stringify(buildEvidence(b))).not.toContain(field.value);
    field.secret = true;
    expect(buildEvidence(b).inputAndDisplayClues).toEqual([]);
  });
  test("identifies the recorded failure without inventing a replay or an expected value", () => {
    const b = fixture();
    const r = buildReport(b);
    expect(r.text).toContain("discountCents");
    expect(r.text).toContain("/api/coupons/apply");
    expect(r.text).toContain("Step 8. Click button (test ID “apply”)");
    expect(r.text).not.toContain("REPRODUCED");
    expect(buildReport(fixture("quantity")).text).toContain("NaN");
    b.failureOracle = { failedRequests: [] };
    expect(buildReport(b).step).toBeUndefined();
    expect(buildReport(b).text).toContain("No failure");
  });
  test("excludes raw DOM, credentials, payloads and identifiers from provider evidence", () => {
    const b = fixture("quantity");
    b.meta.url = "https://private.invalid/?key=private";
    b.actions[0].value = "private";
    b.actions[0].fingerprint.text = "private";
    b.failureOracle.domAssertion!.observedText = "private";
    b.failureOracle.signature = "TypeError: private";
    b.failureOracle.failedRequests = [
      { method: "GET", status: 403, path: "/api/users/1234?auth=private" },
    ];
    const json = JSON.stringify(buildEvidence(b));
    expect(json).not.toMatch(/private|1234|sessionToken|headers/);
    expect(json).toContain("403");
    expect(
      networkSignal(
        "GET",
        "https://test.invalid/api/orders/944?key=secret",
        500,
      ).path,
    ).toBe("/api/orders/:id");
  });
  test("rejects incomplete or oversized AI results", () => {
    const summary = {
      rootCauseHypothesis: "Check the guard",
      evidence: ["HTTP 500"],
      suggestedChecks: ["Inspect the response"],
      fixStrategy: "Guard the error",
      verification: ["Retest"],
    };
    expect(AiSummary.safeParse(summary).success).toBe(true);
    expect(AiSummary.safeParse({ ...summary, evidence: [] }).success).toBe(
      false,
    );
    expect(
      AiSummary.safeParse({ ...summary, fixStrategy: "x".repeat(5000) })
        .success,
    ).toBe(false);
  });
});
