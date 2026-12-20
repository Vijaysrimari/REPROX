import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { normalizeSignature, ReproBundle } from "../../shared/src/index.js";
import type { Action, RunResult, Tier } from "./types.js";

export const PINNED_PLAYWRIGHT_VERSION = "1.66.0";

export interface ExportOptions {
  outDir: string;
  baseline?: RunResult;
  checkAgainst?: string;
  selfCheck?: boolean;
}

export interface CheckRun {
  passed: boolean;
  exitCode: number;
  targetUrl: string;
  output: string;
}

export interface ExportManifest {
  status: "VERIFIED" | "UNVERIFIED" | "SKIPPED";
  verified: boolean;
  playwrightVersion: string;
  originalCheck?: CheckRun;
  fixedCheck?: CheckRun;
  diagnostics: string[];
}

export interface ExportResult {
  outDir: string;
  files: string[];
  manifest: ExportManifest;
}

function locatorExpr(rootExpr: string, tier: Tier): string {
  switch (tier.strategy) {
    case "testid":
      return `${rootExpr}.getByTestId(${JSON.stringify(tier.value)})`;
    case "role":
      return `${rootExpr}.getByRole(${JSON.stringify(tier.role)}, ${JSON.stringify({ name: tier.name, exact: true })})`;
    case "label":
      return `${rootExpr}.getByLabel(${JSON.stringify(tier.value)}, { exact: true })`;
    case "placeholder":
      return `${rootExpr}.getByPlaceholder(${JSON.stringify(tier.value)}, { exact: true })`;
    case "id":
      return `${rootExpr}.locator(${JSON.stringify(`[id=${JSON.stringify(tier.value)}]`)})`;
    case "text":
      return `${rootExpr}.getByText(${JSON.stringify(tier.value)}, { exact: true }).and(${rootExpr}.locator(${JSON.stringify(tier.tag ?? "*")}))`;
    case "css":
      return `${rootExpr}.locator(${JSON.stringify(tier.value)})`;
  }
}

function targetRootExpr(action: Action): string {
  let expr = "page";
  for (const frame of action.frame?.chain ?? []) {
    expr += `.frameLocator(${JSON.stringify(frame)})`;
  }
  for (const shadow of action.shadowPath ?? []) {
    expr += `.locator(${JSON.stringify(shadow)})`;
  }
  return expr;
}

function formatActionStep(
  action: Action,
  recordedOrigin: string,
  resolvedTier?: Tier,
): string[] {
  const lines: string[] = [];
  const label = action.id.replace(/[\r\n\u2028\u2029]/g, " ");
  if (action.type === "navigate") {
    const dest = new URL(action.url ?? recordedOrigin);
    if (
      !["http:", "https:"].includes(dest.protocol) ||
      dest.username ||
      dest.password
    )
      throw new Error("Unsupported recorded navigation URL");
    const rel =
      dest.origin === recordedOrigin
        ? dest.pathname + dest.search + dest.hash
        : dest.href;
    lines.push(
      `  // ${label}: navigate`,
      `  {`,
      `    const nextUrl = ${dest.origin === recordedOrigin ? `new URL(${JSON.stringify(rel)}, BASE).href` : JSON.stringify(rel)};`,
      `    if (page.url() !== nextUrl) await page.goto(nextUrl, { waitUntil: 'domcontentloaded' });`,
      `  }`,
    );
    return lines;
  }

  const chosen = resolvedTier ?? action.locators[0];
  if (!chosen) {
    throw new Error("Cannot export an action without a locator");
  }
  const fallbacks = action.locators.filter(
    (t) => JSON.stringify(t) !== JSON.stringify(chosen),
  );
  const root = targetRootExpr(action);
  const expr = locatorExpr(root, chosen);
  lines.push(`  // ${label}: ${action.type} (${chosen.strategy})`);
  for (const fb of fallbacks) {
    lines.push(
      `  // fallback (${fb.strategy}): ${locatorExpr(root, fb).replace(/[\u2028\u2029]/g, " ")}`,
    );
  }

  switch (action.type) {
    case "click":
      lines.push(`  await ${expr}.click();`);
      break;
    case "dblclick":
      lines.push(`  await ${expr}.dblclick();`);
      break;
    case "fill":
      lines.push(
        `  await ${expr}.fill(${JSON.stringify(action.value ?? "")});`,
      );
      break;
    case "select":
      lines.push(
        `  await ${expr}.selectOption(${JSON.stringify(action.value ?? "")});`,
      );
      break;
    case "check":
      lines.push(
        `  await ${expr}.setChecked(${JSON.stringify(action.value !== "false")});`,
      );
      break;
    case "press":
      lines.push(
        `  await ${expr}.press(${JSON.stringify(action.key ?? "Enter")});`,
      );
      break;
  }
  return lines;
}

const INLINED_HELPERS = `const VOLATILE_PARAMS = new Set(['_', '_t', 't', 'ts', 'timestamp', 'nonce', 'cb', 'cachebust', 'rand']);
const TRACKER_HOSTS = /(^|\\.)(google-analytics\\.com|googletagmanager\\.com|doubleclick\\.net|segment\\.io|mixpanel\\.com|hotjar\\.com|amplitude\\.com|clarity\\.ms|connect\\.facebook\\.net|sentry\\.io|backtrace\\.io)$/;
const STRIP_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie']);

function normalizeUrl(input: string): string {
  const url = new URL(input);
  for (const key of Array.from(url.searchParams.keys())) {
    if (VOLATILE_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.hash = '';
  return url.href;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonicalValue(v)]),
    );
  }
  if (typeof value === 'string') {
    return value
      .replace(/\\b[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}\\b/gi, '<uuid>')
      .replace(/\\b\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(?:\\.\\d+)?(?:Z|[+-]\\d\\d:\\d\\d)/gi, '<time>');
  }
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1e12 && value < 1e13) {
    return '<epoch-ms>';
  }
  return value;
}

function normalizeBody(body: string): string {
  let content = body;
  try {
    const parsed = JSON.parse(body);
    const graph = parsed && typeof parsed === 'object' && typeof parsed.operationName === 'string';
    content = JSON.stringify(canonicalValue(graph ? { operationName: parsed.operationName, variables: parsed.variables ?? {} } : parsed));
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
}

function stubKey(method: string, url: string, body?: string | null): string {
  const { pathname, search } = new URL(normalizeUrl(url));
  return method.toUpperCase() + ' ' + pathname + search + (body ? '#' + normalizeBody(body) : '');
}

function normalizeSignature(message: string): string {
  return message
    .replace(/https?:\\/\\/[^\\s)]+/gi, '')
    .replace(/(?:[\\w./\\\\-]+\\.(?:m?js|tsx?|jsx)):\\d+(?::\\d+)?/gi, '')
    .replace(/\\.[\\da-f]{6,}(?=\\.m?js\\b)/gi, '')
    .replace(/\\b(?:0x[\\da-f]+|\\d+)\\b/gi, '')
    .replace(/\\s+/g, ' ')
    .trim();
}

function signatureMatches(expected: string, actual: string): boolean {
  const a = normalizeSignature(expected);
  const b = normalizeSignature(actual);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a) || a.split(/\\s+at\\s+/)[0] === b.split(/\\s+at\\s+/)[0];
}

async function stubApi(page: Page, entryUrl: string, recordedOrigin: string) {
  const entries = new Map(fixture.networkStubs.map((s) => [s.key, s]));
  const positions = new Map<string, number>();
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      await route.continue();
      return;
    }
    const to = new URL(url);
    if (TRACKER_HOSTS.test(to.hostname)) {
      await route.fulfill({ status: 204 });
      return;
    }
    if (request.isNavigationRequest() && request.resourceType() === 'document' && to.href === entryUrl && new URL(entryUrl).origin === recordedOrigin && fixture.document.ssrHint && fixture.document.htmlSnapshot) {
      await route.fulfill({ contentType: 'text/html', body: fixture.document.htmlSnapshot });
      return;
    }
    if (!['fetch', 'xhr'].includes(request.resourceType())) {
      await route.continue();
      return;
    }
    const key = stubKey(request.method(), url, request.postData());
    const stub = entries.get(key) ?? fixture.networkStubs.find((s) => s.method.toUpperCase() === request.method().toUpperCase() && s.urlPattern === to.pathname);
    if (!stub) {
      await route.abort();
      return;
    }
    const count = positions.get(stub.key) ?? 0;
    const item = stub.sequence[Math.min(count, stub.sequence.length - 1)];
    positions.set(stub.key, count + 1);
    if (item.failed) {
      await route.abort('failed');
      return;
    }
    const headers: Record<string, string> = {};
    const origin = await request.headerValue('origin');
    for (const [k, v] of Object.entries(item.headers)) {
      const lower = k.toLowerCase();
      if (STRIP_HEADERS.has(lower)) continue;
      if (origin && (lower === 'access-control-allow-origin' || lower === 'access-control-allow-credentials')) continue;
      headers[k] = String(v);
    }
    if (origin) {
      headers['access-control-allow-origin'] = origin;
      headers['access-control-allow-credentials'] = 'true';
    }
    await route.fulfill({ status: item.status, headers, body: item.body ?? '' });
  });
}`;

export function generateSpecFiles(
  input: unknown,
  baseline?: RunResult,
): Record<string, string> {
  const bundle = ReproBundle.parse(input);
  const startUrl = new URL(bundle.meta.url);
  const recordedOrigin = startUrl.origin;
  const entryPath = startUrl.pathname + startUrl.search + startUrl.hash;
  const stopId =
    bundle.failureOracle.failurePointActionId ?? bundle.actions.at(-1)!.id;
  const stopIndex = bundle.actions.findIndex((a) => a.id === stopId);
  const steps =
    stopIndex >= 0 ? bundle.actions.slice(0, stopIndex + 1) : bundle.actions;
  const resolvedTiers = baseline?.perRun[0]?.locatorTiersUsed ?? {};

  const actionLines = steps.flatMap((action) =>
    formatActionStep(action, recordedOrigin, resolvedTiers[action.id]),
  );

  const assertions: string[] = [
    `  await page.waitForTimeout(400);`,
    `  await expect(page.locator('body')).not.toHaveText(/^\\s*$/);`,
  ];
  if (bundle.failureOracle.signature) {
    assertions.push(
      `  expect(errors.filter((err) => signatureMatches(${JSON.stringify(bundle.failureOracle.signature)}, err))).toEqual([]);`,
    );
  }
  const dom = bundle.failureOracle.domAssertion;
  if (dom) {
    const domExpr = locatorExpr("page", dom.locators[0]);
    if (dom.kind === "badText" && dom.observedText) {
      assertions.push(
        `  await expect(${domExpr}).not.toHaveText(${JSON.stringify(dom.observedText)});`,
      );
    }
    if (dom.kind === "blank") {
      assertions.push(`  await expect(${domExpr}).not.toHaveText(/^\\s*$/);`);
    }
    if (dom.expectedText) {
      assertions.push(
        `  await expect(${domExpr}).toContainText(${JSON.stringify(dom.expectedText)});`,
      );
    }
  }

  const fixtureData = {
    meta: bundle.meta,
    initialState: bundle.initialState,
    document: bundle.document,
    networkStubs: bundle.networkStubs,
  };

  const specTs = `import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import fixture from './fixtures/stubs.json' with { type: 'json' };

const BASE = process.env.BASE_URL ?? ${JSON.stringify(recordedOrigin)};

${INLINED_HELPERS}

test.use({
  viewport: fixture.meta.viewport,
  deviceScaleFactor: fixture.meta.deviceScaleFactor,
  locale: fixture.meta.locale,
  timezoneId: fixture.meta.timezone,
  userAgent: fixture.meta.userAgent,
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
});

test('reproduced bug stays fixed', async ({ page }) => {
  const entryUrl = new URL(${JSON.stringify(entryPath)}, BASE).href;
  const origin = new URL(entryUrl).origin;
  const errors: string[] = [];

  await page.addInitScript(
    ({ seed, expectedOrigin, state }) => {
      let n = seed;
      function random() {
        n += 0x6d2b79f5;
        let t = Math.imul(n ^ (n >>> 15), n | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      }
      Math.random = random;
      Object.defineProperty(crypto, 'randomUUID', {
        configurable: true,
        value: () =>
          'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const b = Math.floor(random() * 16);
            return (c === 'x' ? b : (b & 3) | 8).toString(16);
          }),
      });
      if (location.origin === expectedOrigin) {
        for (const [k, v] of Object.entries(state.localStorage)) {
          if (localStorage.getItem(k) === null) localStorage.setItem(k, String(v));
        }
        for (const [k, v] of Object.entries(state.sessionStorage)) {
          if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, String(v));
        }
      }
      const injectStyle = () => {
        const el = document.createElement('style');
        el.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
        document.documentElement.append(el);
      };
      if (document.documentElement) injectStyle();
      else document.addEventListener('DOMContentLoaded', injectStyle, { once: true });
    },
    { seed: fixture.meta.randomSeed, expectedOrigin: origin, state: fixture.initialState },
  );

  await stubApi(page, entryUrl, ${JSON.stringify(recordedOrigin)});
  await page.clock.install({ time: new Date(fixture.meta.clockSeed) });
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(entryUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(350);

${actionLines.join("\n")}

${assertions.join("\n")}
});
`;

  const configTs = `import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'repro.spec.ts',
  timeout: 30000,
  use: {
    trace: 'retain-on-failure',
  },
});
`;

  const pkgJson = JSON.stringify(
    {
      name: "reprobox-exported-test",
      private: true,
      type: "module",
      scripts: {
        test: "playwright test",
      },
      devDependencies: {
        "@playwright/test": PINNED_PLAYWRIGHT_VERSION,
      },
    },
    null,
    2,
  );

  const readme = `# ReproBox Exported Reproduction

Generated from \`${bundle.meta.url}\` (${steps.length} step(s)).

## Run

\`\`\`bash
npm install
npx playwright install chromium
npx playwright test
\`\`\`

To verify a patched build at another origin:

\`\`\`bash
BASE_URL=http://127.0.0.1:4001 npx playwright test
\`\`\`
`;

  return {
    "repro.spec.ts": specTs,
    "fixtures/stubs.json": JSON.stringify(fixtureData, null, 2),
    "playwright.config.ts": configTs,
    "package.json": pkgJson,
    "README.md": readme,
  };
}

function findPlaywrightPackageDir(): string {
  const req = createRequire(import.meta.url);
  const pkgPath = req.resolve("@playwright/test/package.json");
  return dirname(pkgPath);
}

async function runPlaywrightTest(
  outDir: string,
  baseUrl: string,
): Promise<CheckRun> {
  const pwDir = findPlaywrightPackageDir();
  const cliJs = join(pwDir, "cli.js");
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [cliJs, "test"], {
      cwd: outDir,
      env: { ...process.env, BASE_URL: baseUrl },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += String(chunk);
    });
    child.on("close", (code) => {
      resolveRun({
        passed: code === 0,
        exitCode: code ?? 1,
        targetUrl: baseUrl,
        output,
      });
    });
  });
}

async function ensureResolvablePlaywright(
  outDir: string,
): Promise<() => Promise<void>> {
  const localReq = createRequire(join(outDir, "package.json"));
  try {
    localReq.resolve("@playwright/test");
    return async () => {};
  } catch {
    const pwDir = findPlaywrightPackageDir();
    const nm = join(outDir, "node_modules");
    const scopeDir = join(nm, "@playwright");
    const linkPath = join(scopeDir, "test");
    const createdNm = !existsSync(nm);
    await mkdir(scopeDir, { recursive: true });
    if (!existsSync(linkPath)) {
      await symlink(
        pwDir,
        linkPath,
        process.platform === "win32" ? "junction" : "dir",
      );
      return async () => {
        const stat = await lstat(linkPath).catch(() => undefined);
        if (stat?.isSymbolicLink())
          await rm(linkPath, { recursive: true, force: true });
        if (createdNm) await rm(nm, { recursive: true, force: true });
      };
    }
    return async () => {};
  }
}

export async function exportSpec(
  input: unknown,
  options: ExportOptions,
): Promise<ExportResult> {
  const bundle = ReproBundle.parse(input);
  const outDir = resolve(options.outDir);
  const generated = generateSpecFiles(bundle, options.baseline);

  const written: string[] = [];
  for (const [relPath, content] of Object.entries(generated)) {
    const abs = join(outDir, relPath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
    written.push(abs);
  }

  let manifest: ExportManifest = {
    status: "SKIPPED",
    verified: false,
    playwrightVersion: PINNED_PLAYWRIGHT_VERSION,
    diagnostics: [],
  };

  if (options.selfCheck !== false) {
    const cleanup = await ensureResolvablePlaywright(outDir);
    try {
      const origin = new URL(bundle.meta.url).origin;
      const originalCheck = await runPlaywrightTest(outDir, origin);
      const diagnostics: string[] = [];

      if (originalCheck.passed) {
        diagnostics.push(
          "Self-check expected repro.spec.ts to FAIL against the original target, but it passed.",
        );
      } else if (bundle.failureOracle.signature) {
        const core = normalizeSignature(bundle.failureOracle.signature)
          .split(/\s+at\s+/)[0]
          .replace(/\(\)\s*$/, "")
          .trim();
        if (core && !originalCheck.output.includes(core)) {
          diagnostics.push(
            `Self-check failed on original target, but output did not contain expected signature "${core}".`,
          );
        }
      } else if (
        bundle.failureOracle.domAssertion?.observedText &&
        !originalCheck.output.includes(
          bundle.failureOracle.domAssertion.observedText,
        )
      ) {
        diagnostics.push(
          `Self-check failed on original target, but output did not mention observedText "${bundle.failureOracle.domAssertion.observedText}".`,
        );
      }

      let fixedCheck: CheckRun | undefined;
      if (options.checkAgainst) {
        fixedCheck = await runPlaywrightTest(outDir, options.checkAgainst);
        if (!fixedCheck.passed) {
          diagnostics.push(
            `Self-check expected repro.spec.ts to PASS against ${options.checkAgainst}, but it failed (exit ${fixedCheck.exitCode}).`,
          );
        }
      }

      const verified = diagnostics.length === 0;
      manifest = {
        status: verified ? "VERIFIED" : "UNVERIFIED",
        verified,
        playwrightVersion: PINNED_PLAYWRIGHT_VERSION,
        originalCheck,
        ...(fixedCheck ? { fixedCheck } : {}),
        diagnostics,
      };
    } finally {
      await cleanup();
    }
  }

  const manifestPath = join(outDir, "export-manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  written.push(manifestPath);

  return { outDir, files: written, manifest };
}

export async function readExportManifest(
  outDir: string,
): Promise<ExportManifest> {
  return JSON.parse(
    await readFile(join(outDir, "export-manifest.json"), "utf8"),
  ) as ExportManifest;
}
