import { describe, expect, test } from "vitest";
import sampleRaw from "../../../fixtures/schema-v1.json" with { type: "json" };
import {
  ReproBundle,
  type ReproBundle as Bundle,
} from "../../shared/src/index.js";
import { pruneBundle, staticFilterAndTruncate } from "./prune.js";
import type { RunResult } from "./types.js";

const sample = ReproBundle.parse(sampleRaw);

function makeBundle(actions: Bundle["actions"]): Bundle {
  return {
    ...sample,
    actions,
    networkStubs: [
      {
        key: "GET /api/stock",
        method: "GET",
        urlPattern: "/api/stock",
        sequence: [
          {
            status: 200,
            headers: {},
            body: '{"available":12}',
            bodyEncoding: "utf8",
            latencyMs: 5,
          },
          {
            status: 200,
            headers: {},
            body: '{"available":11}',
            bodyEncoding: "utf8",
            latencyMs: 5,
          },
        ],
      },
      {
        key: "GET /unused",
        method: "GET",
        urlPattern: "/unused",
        sequence: [
          {
            status: 200,
            headers: {},
            body: "{}",
            bodyEncoding: "utf8",
            latencyMs: 5,
          },
        ],
      },
    ],
    failureOracle: {
      signature: "Fixture checkout error",
      failedRequests: [],
      failurePointActionId: "act_4",
    },
  };
}

const mkAction = (
  id: string,
  type: Bundle["actions"][number]["type"],
  value?: string,
  testid = id,
): Bundle["actions"][number] => ({
  id,
  ts: 100,
  type,
  locators: [{ strategy: "testid", value: testid }],
  ...(value !== undefined ? { value } : {}),
  fingerprint: { tag: type === "fill" ? "input" : "button" },
});

function fakeResult(actions: Bundle["actions"], hit: boolean): RunResult {
  return {
    status: hit ? "REPRODUCED" : "NOT_REPRODUCED",
    bundleHash: "hash",
    warnings: [],
    artifacts: [],
    perRun: Array.from({ length: 3 }, () => ({
      hit,
      partial: hit,
      blank: false,
      outcome: hit ? "hit" : "miss",
      oracleParts: { signature: hit, dom: false, requests: false },
      stepsCompleted: actions.length,
      locatorTiersUsed: {},
      consoleErrors: hit ? ["Fixture checkout error"] : [],
      failedRequests: [],
      unmatchedRequests: [],
      durationMs: 10,
      warnings: [],
      artifacts: [],
      consumed: [{ key: "GET /api/stock", index: 0 }],
    })),
  };
}

describe("pruner", () => {
  test("merges consecutive fills on same target and truncates after failurePointActionId", () => {
    const bundle = makeBundle([
      mkAction("act_1", "fill", "a", "coupon"),
      mkAction("act_2", "fill", "ab", "coupon"),
      mkAction("act_3", "click", undefined, "noise"),
      mkAction("act_4", "click", undefined, "apply"),
      mkAction("act_5", "click", undefined, "after-crash"),
    ]);

    const filtered = staticFilterAndTruncate(bundle);
    expect(filtered.map((a) => a.id)).toEqual(["act_2", "act_3", "act_4"]);
    expect(filtered[0].value).toBe("ab");
  });

  test("ddmin shrinks irrelevant steps, obeys replay budget, and trims unconsumed stubs", async () => {
    const bundle = makeBundle([
      mkAction("act_1", "click", undefined, "noise-1"),
      mkAction("act_2", "click", undefined, "noise-2"),
      mkAction("act_3", "fill", "EXPIRED", "coupon"),
      mkAction("act_4", "click", undefined, "apply"),
    ]);

    const result = await pruneBundle(bundle, {
      maxReplays: 20,
      runner: async (candidate, runs) => {
        const ids = new Set(candidate.actions.map((a) => a.id));
        const hit = ids.has("act_3") && ids.has("act_4");
        const res = fakeResult(candidate.actions, hit);
        res.perRun = res.perRun.slice(0, runs);
        return res;
      },
    });

    expect(result.bundle.actions.map((a) => a.id)).toEqual(["act_3", "act_4"]);
    expect(result.report.before).toBe(4);
    expect(result.report.after).toBe(2);
    expect(result.report.replays).toBeLessThanOrEqual(20);
    expect(result.bundle.networkStubs).toHaveLength(1);
    expect(result.bundle.networkStubs[0].key).toBe("GET /api/stock");
    expect(result.bundle.networkStubs[0].sequence).toHaveLength(1);
  });

  test("rejects a reduction when the fallback cannot reproduce the failure", async () => {
    const bundle = makeBundle([mkAction("act_4", "click", undefined, "apply")]);
    await expect(
      pruneBundle(bundle, {
        runner: async (candidate) => fakeResult(candidate.actions, false),
      }),
    ).rejects.toThrow(/confirm/);
  });

  test("falls back to Stage 2 if 3/3 confirmation fails", async () => {
    const bundle = makeBundle([
      mkAction("act_1", "click", undefined, "setup"),
      mkAction("act_2", "click", undefined, "noise"),
      mkAction("act_4", "click", undefined, "apply"),
    ]);

    const result = await pruneBundle(bundle, {
      runner: async (candidate, runs) => {
        const ids = new Set(candidate.actions.map((a) => a.id));
        const hit =
          runs === 1 ? ids.has("act_4") : ids.has("act_1") && ids.has("act_4");
        const res = fakeResult(candidate.actions, hit);
        res.perRun = res.perRun.slice(0, runs);
        return res;
      },
    });

    expect(result.bundle.actions.map((a) => a.id)).toEqual([
      "act_1",
      "act_2",
      "act_4",
    ]);
    expect(result.baseline.status).toBe("REPRODUCED");
  });
});
