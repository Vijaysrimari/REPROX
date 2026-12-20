import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, test } from "vitest";
import {
  ReproBundle,
  stubKey,
  normalizeSignature,
} from "../../shared/src/index.js";
import { generateSpecFiles, PINNED_PLAYWRIGHT_VERSION } from "./spec-export.js";
import type { RunResult } from "./types.js";

const checkoutBundle = ReproBundle.parse(
  JSON.parse(
    readFileSync(
      new URL("../../../fixtures/golden/checkout.repro", import.meta.url),
      "utf8",
    ),
  ),
);

describe("spec-export", () => {
  test("keeps multiline action labels on their comment line", () => {
    const bundle = structuredClone(checkoutBundle);
    bundle.actions[0].id = "first\nsecond\u2028third";
    expect(generateSpecFiles(bundle)["repro.spec.ts"]).toContain(
      "// first second third:",
    );
  });
  test("emits standalone spec files with pinned version, BASE_URL, fallback comments, and baseline tier", async () => {
    const baseline: RunResult = {
      status: "REPRODUCED",
      bundleHash: "abc",
      warnings: [],
      artifacts: [],
      perRun: [
        {
          hit: true,
          partial: true,
          blank: false,
          outcome: "hit",
          oracleParts: { signature: true, dom: false, requests: true },
          stepsCompleted: checkoutBundle.actions.length,
          locatorTiersUsed: {
            act_8: { strategy: "role", role: "button", name: "Apply" },
          },
          consoleErrors: [],
          failedRequests: [],
          unmatchedRequests: [],
          durationMs: 10,
          warnings: [],
          artifacts: [],
          consumed: [],
        },
      ],
    };

    const files = generateSpecFiles(checkoutBundle, baseline);
    expect(Object.keys(files).sort()).toEqual([
      "README.md",
      "fixtures/stubs.json",
      "package.json",
      "playwright.config.ts",
      "repro.spec.ts",
    ]);

    const pkg = JSON.parse(files["package.json"]) as {
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies["@playwright/test"]).toBe(
      PINNED_PLAYWRIGHT_VERSION,
    );

    const spec = files["repro.spec.ts"];
    expect(spec).toContain(
      "const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4000';".replace(
        /'/g,
        '"',
      ),
    );
    expect(spec).toContain(
      `page.getByRole("button", {"name":"Apply","exact":true}).click()`,
    );
    expect(spec).toContain(`// fallback (testid): page.getByTestId("apply")`);
    expect(spec).toContain("expect(errors.filter");
    expect(spec).toContain("not.toHaveText(/^\\s*$/)");
  });

  test("inlined stubKey and normalizeSignature helpers stay aligned with @reprobox/shared", async () => {
    const files = generateSpecFiles(checkoutBundle);
    const spec = files["repro.spec.ts"];

    const helperMatch = spec.match(
      /const VOLATILE_PARAMS[\s\S]*?function signatureMatches[\s\S]*?\n\}/,
    );
    expect(helperMatch).not.toBeNull();
    const runnable = ts.transpileModule(helperMatch![0], {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText;

    const fn = new Function(
      "createHash",
      `${runnable}; return { stubKey, normalizeSignature };`,
    ) as (h: typeof createHash) => {
      stubKey: (m: string, u: string, b?: string | null) => string;
      normalizeSignature: (msg: string) => string;
    };
    const { stubKey: exportedKey, normalizeSignature: exportedNorm } =
      fn(createHash);

    const url = "https://EXAMPLE.test/api/Orders?b=2&_t=12345&a=1#frag";
    const body1 = JSON.stringify({
      id: "11111111-1111-4111-8111-111111111111",
      ts: "2026-12-12T00:00:00.000Z",
      z: 1,
      a: 2,
    });
    const body2 = JSON.stringify({
      a: 2,
      z: 1,
      ts: "2027-01-01T10:00:00.000Z",
      id: "22222222-2222-4222-8222-222222222222",
    });

    expect(exportedKey("post", url, body1)).toBe(
      await stubKey("post", url, body1),
    );
    expect(exportedKey("post", url, body1)).toBe(
      exportedKey("POST", url, body2),
    );
    expect(
      exportedKey(
        "POST",
        "https://a.test/graphql",
        JSON.stringify({
          operationName: "Search",
          variables: { q: "x" },
          query: "a",
        }),
      ),
    ).toBe(
      await stubKey(
        "POST",
        "https://a.test/graphql",
        JSON.stringify({
          operationName: "Search",
          variables: { q: "x" },
          query: "b",
        }),
      ),
    );

    const sig = "TypeError 42 at https://demo.test/assets/main.a1b2c3.js:12:4";
    expect(exportedNorm(sig)).toBe(normalizeSignature(sig));
  });
});
