import { chromium, type Browser } from "playwright";
import {
  normalizeSignature,
  ReproBundle,
  type ReproBundle as Bundle,
} from "../../shared/src/index.js";
import { runBundle } from "./engine.js";
import { signatureMatches } from "./oracle.js";
import type { Action, RunResult } from "./types.js";

export interface PruneReport {
  before: number;
  after: number;
  replays: number;
  durationMs: number;
}

export interface PruneOptions {
  browser?: Browser;
  headless?: boolean;
  maxReplays?: number;
  maxDurationMs?: number;
  guardUrl?: (url: string) => Promise<void>;
  runner?: (bundle: Bundle, runs: number) => Promise<RunResult>;
  onProgress?: (message: string) => void;
}

export interface PruneResult {
  bundle: Bundle;
  report: PruneReport;
  baseline: RunResult;
}

const allowedActionTypes = new Set<Action["type"]>([
  "click",
  "dblclick",
  "fill",
  "select",
  "check",
  "press",
  "navigate",
]);

function sameTarget(a: Action, b: Action): boolean {
  return (
    JSON.stringify(a.locators) === JSON.stringify(b.locators) &&
    JSON.stringify(a.frame ?? null) === JSON.stringify(b.frame ?? null) &&
    JSON.stringify(a.shadowPath ?? null) ===
      JSON.stringify(b.shadowPath ?? null)
  );
}

export function staticFilterAndTruncate(bundle: Bundle): Action[] {
  const filtered: Action[] = [];
  for (const action of bundle.actions) {
    if (!allowedActionTypes.has(action.type)) continue;
    const prev = filtered.at(-1);
    if (
      action.type === "fill" &&
      prev?.type === "fill" &&
      sameTarget(prev, action)
    ) {
      filtered[filtered.length - 1] = action;
      continue;
    }
    filtered.push(action);
  }

  const failureId = bundle.failureOracle.failurePointActionId;
  if (failureId) {
    const idx = filtered.findIndex((a) => a.id === failureId);
    if (idx >= 0) return filtered.slice(0, idx + 1);
  }
  return filtered;
}

function buildCandidate(bundle: Bundle, actions: Action[]): Bundle {
  const failureId = bundle.failureOracle.failurePointActionId;
  const hasFailurePoint =
    failureId !== undefined && actions.some((a) => a.id === failureId);
  return {
    ...bundle,
    actions,
    failureOracle: {
      ...bundle.failureOracle,
      failurePointActionId: hasFailurePoint
        ? failureId
        : actions.at(-1)?.id,
    },
  };
}

function rebuildStubs(
  stubs: Bundle["networkStubs"],
  consumed: { key: string; index: number }[],
): Bundle["networkStubs"] {
  const maxByKey = new Map<string, number>();
  for (const item of consumed) {
    const prev = maxByKey.get(item.key) ?? -1;
    if (item.index > prev) maxByKey.set(item.key, item.index);
  }
  return stubs.flatMap((stub) => {
    const max = maxByKey.get(stub.key);
    if (max === undefined) return [];
    return [{ ...stub, sequence: stub.sequence.slice(0, max + 1) }];
  });
}

function matchesOracle(
  bundle: Bundle,
  actions: Action[],
  result: RunResult,
): boolean {
  if (result.status !== "REPRODUCED" || result.perRun.length === 0) {
    return false;
  }
  const expectedSig = bundle.failureOracle.signature;
  const expectedNorm = expectedSig ? normalizeSignature(expectedSig) : "";
  const requiresDom = Boolean(bundle.failureOracle.domAssertion);

  return result.perRun.every((run) => {
    if (!run.hit || run.issue || run.stepsCompleted !== actions.length) {
      return false;
    }
    if (expectedSig) {
      const sigOk =
        run.oracleParts.signature &&
        run.consoleErrors.some(
          (err) =>
            normalizeSignature(err) === expectedNorm ||
            signatureMatches(expectedSig, err),
        );
      if (!sigOk) return false;
    }
    if (requiresDom && !run.oracleParts.dom) return false;
    return true;
  });
}

function splitChunks<T>(items: T[], count: number): T[][] {
  const chunks: T[][] = [];
  const size = Math.ceil(items.length / count);
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function pruneBundle(
  input: unknown,
  options: PruneOptions = {},
): Promise<PruneResult> {
  const bundle = ReproBundle.parse(input);
  const start = Date.now();
  const maxReplays = options.maxReplays ?? 20;
  const maxDurationMs = options.maxDurationMs ?? 90_000;
  const stage2Actions = staticFilterAndTruncate(bundle);
  if (!stage2Actions.length) {
    throw new Error("Cannot prune a bundle with zero actions");
  }

  let ownedBrowser: Browser | undefined;
  const execute =
    options.runner ??
    (async (candidate: Bundle, runs: number) => {
      if (!ownedBrowser) {
        ownedBrowser =
          options.browser ??
          (await chromium.launch({ headless: options.headless ?? true }));
      }
      return runBundle(candidate, {
        mode: "reproduce",
        browser: ownedBrowser,
        runs,
        guardUrl: options.guardUrl,
      });
    });

  let replays = 0;
  const cache = new Map<string, boolean>();
  const keyOf = (actions: Action[]) => actions.map((a) => a.id).join("|");
  const budgetLeft = () =>
    replays < maxReplays && Date.now() - start < maxDurationMs;

  async function testBatch(candidates: Action[][]): Promise<Action[] | undefined> {
    const unseen: Action[][] = [];
    for (const candidate of candidates) {
      if (!candidate.length) continue;
      const key = keyOf(candidate);
      if (cache.has(key)) {
        if (cache.get(key)) return candidate;
        continue;
      }
      if (!unseen.some((item) => keyOf(item) === key)) {
        unseen.push(candidate);
      }
    }

    let best: Action[] | undefined;
    for (let i = 0; i < unseen.length && budgetLeft(); i += 2) {
      const remaining = maxReplays - replays;
      const slice = unseen.slice(i, i + Math.min(2, remaining));
      if (!slice.length) break;
      replays += slice.length;
      options.onProgress?.(
        `Testing ${slice.length} candidate(s) (replay ${replays}/${maxReplays})`,
      );
      const outcomes = await Promise.all(
        slice.map(async (actions) => {
          const res = await execute(buildCandidate(bundle, actions), 1);
          const ok = matchesOracle(bundle, actions, res);
          cache.set(keyOf(actions), ok);
          return ok ? actions : undefined;
        }),
      );
      for (const hit of outcomes) {
        if (hit && (!best || hit.length < best.length)) best = hit;
      }
      if (best) return best;
    }
    return undefined;
  }

  try {
    let current = stage2Actions;
    cache.set(keyOf(current), true);

    const navSuffixes: Action[][] = [];
    for (let i = current.length - 1; i > 0; i--) {
      if (current[i].type === "navigate") {
        navSuffixes.push(current.slice(i));
      }
    }
    if (navSuffixes.length && budgetLeft()) {
      const shortest = await testBatch(navSuffixes);
      if (shortest) current = shortest;
    }

    let granularity = 2;
    while (current.length >= 2 && budgetLeft()) {
      const chunks = splitChunks(current, granularity);
      const candidates: Action[][] = [];
      for (let i = 0; i < chunks.length; i++) {
        const complement = chunks.flatMap((c, idx) => (idx === i ? [] : c));
        if (complement.length) candidates.push(complement);
      }
      if (chunks.length > 2) {
        for (const chunk of chunks) {
          if (chunk.length) candidates.push(chunk);
        }
      }

      const reduced = await testBatch(candidates);
      if (reduced) {
        current = reduced;
        granularity = Math.min(
          current.length,
          Math.max(2, granularity - 1),
        );
      } else {
        if (granularity >= current.length) break;
        granularity = Math.min(current.length, granularity * 2);
      }
    }

    let finalActions = current;
    let baseline = await execute(buildCandidate(bundle, finalActions), 3);
    if (
      !matchesOracle(bundle, finalActions, baseline) &&
      keyOf(finalActions) !== keyOf(stage2Actions)
    ) {
      finalActions = stage2Actions;
      baseline = await execute(buildCandidate(bundle, finalActions), 3);
    }

    const candidateBundle = buildCandidate(bundle, finalActions);
    if (!matchesOracle(bundle, finalActions, baseline)) {
      throw new Error("Pruning could not confirm the original failure in the retained steps");
    }
    const consumed = baseline.perRun.flatMap(run => run.consumed);
    const finalBundle = ReproBundle.parse({
      ...candidateBundle,
      networkStubs: rebuildStubs(bundle.networkStubs, consumed),
    });

    let confirmedBundle = candidateBundle;
    if (JSON.stringify(finalBundle.networkStubs) !== JSON.stringify(candidateBundle.networkStubs)) {
      const trimmed = await execute(finalBundle, 3);
      if (matchesOracle(bundle, finalActions, trimmed)) {
        confirmedBundle = finalBundle;
        baseline = trimmed;
      }
    }
    return {
      bundle: confirmedBundle,
      baseline,
      report: {
        before: bundle.actions.length,
        after: finalActions.length,
        replays,
        durationMs: Date.now() - start,
      },
    };
  } finally {
    if (!options.browser) await ownedBrowser?.close();
  }
}
