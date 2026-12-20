import type { Page } from "playwright";
import {
  normalizeSignature,
  type ReproBundle,
} from "../../shared/src/index.js";
import { asLocator } from "./locators.js";
import type { Observation, PerRun } from "./types.js";

export function signatureMatches(expected: string, actual: string): boolean {
  const canonical = (s: string) =>
    normalizeSignature(s).replace(/["']/g, "").replace(/:\s+/g, ":");
  const a = canonical(expected);
  const b = canonical(actual);
  if (!a || !b) return false;
  return (
    a === b ||
    a.includes(b) ||
    b.includes(a) ||
    a.split(/\s+at\s+/)[0] === b.split(/\s+at\s+/)[0]
  );
}

export async function observe(
  page: Page,
  oracle: ReproBundle["failureOracle"],
  errors: string[],
  failed: ReproBundle["failureOracle"]["failedRequests"],
): Promise<Observation & Pick<PerRun, "oracleParts">> {
  const signature =
    !!oracle.signature &&
    errors.some((entry) => signatureMatches(oracle.signature!, entry));

  const assertion = oracle.domAssertion;
  let dom = false;
  if (assertion) {
    for (const tier of assertion.locators) {
      const el = asLocator(page, tier);
      if ((await el.count()) !== 1 || !(await el.isVisible())) continue;
      const text = (await el.innerText()).trim();
      dom =
        assertion.kind === "blank" ? !text : text === assertion.observedText;
      break;
    }
  }

  const blank = !(await page.locator("body").innerText()).trim();
  if (assertion?.kind === "blank" && blank) dom = true;

  const matches = oracle.failedRequests.map((expectedReq) =>
    failed.some(
      (actual) =>
        actual.method === expectedReq.method &&
        actual.path === expectedReq.path &&
        actual.status === expectedReq.status,
    ),
  );
  const requests = matches.length > 0 && matches.every(Boolean);

  const required: boolean[] = [];
  if (oracle.signature) required.push(signature);
  if (assertion) required.push(dom);
  if (!required.length && matches.length) required.push(...matches);

  return {
    hit: required.length > 0 && required.every(Boolean),
    partial: required.some(Boolean),
    blank,
    oracleParts: { signature, dom, requests },
  };
}
