import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page, type Route } from "playwright";
import { ReproBundle } from "../../shared/src/index.js";
import { compareScreens } from "./artifacts.js";
import { classify } from "./classify.js";
import { buildInitScript } from "./determinism.js";
import { resolveAction } from "./locators.js";
import { observe } from "./oracle.js";
import { sequencer } from "./stubs.js";
import type { Action, Options, PerRun, RunResult } from "./types.js";

const trackerHost =
  /(^|\.)(google-analytics\.com|googletagmanager\.com|doubleclick\.net|segment\.io|mixpanel\.com|hotjar\.com|amplitude\.com|clarity\.ms|connect\.facebook\.net|sentry\.io|backtrace\.io)$/;

const stripHeaders = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "set-cookie",
]);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function webUrl(value: string): URL {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("Use an HTTP or HTTPS URL without embedded credentials");
  }
  return url;
}

function target(original: string, recorded: string, patched?: string): string {
  const url = webUrl(original);
  const source = webUrl(recorded);
  if (patched && source.origin === url.origin) {
    return new URL(url.pathname + url.search + url.hash, webUrl(patched).origin)
      .href;
  }
  return url.href;
}

function emptyRun(): PerRun {
  return {
    hit: false,
    partial: false,
    blank: true,
    outcome: "miss",
    oracleParts: { signature: false, dom: false, requests: false },
    stepsCompleted: 0,
    locatorTiersUsed: {},
    consoleErrors: [],
    failedRequests: [],
    unmatchedRequests: [],
    durationMs: 0,
    warnings: [],
    artifacts: [],
    consumed: [],
  };
}

function sanitizeHeaders(
  raw: Record<string, string>,
  origin: string | null,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const lower = key.toLowerCase();
    if (stripHeaders.has(lower)) continue;
    if (
      origin &&
      (lower === "access-control-allow-origin" ||
        lower === "access-control-allow-credentials")
    ) {
      continue;
    }
    headers[key] = value;
  }
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-credentials"] = "true";
  }
  return headers;
}

async function perform(
  page: Page,
  action: Action,
  result: PerRun,
  options: Options,
  bundle: ReproBundle,
): Promise<void> {
  if (action.frame?.supported === false) {
    result.issue = "UNSUPPORTED_FRAME";
    return;
  }
  if (action.type === "navigate") {
    if (!action.url) throw new Error("Missing navigation URL");
    const next = target(action.url, bundle.meta.url, options.targetUrl);
    if (page.url() !== next) {
      await page.goto(next, { waitUntil: "domcontentloaded" });
    }
    return;
  }
  const match = await resolveAction(
    page,
    action,
    options.timeouts?.action ?? 8000,
  );
  if (!match) {
    result.issue = "LOCATOR_DRIFT";
    result.warnings.push(
      `Locator drift on ${action.id}; tried: ${action.locators.map((t) => t.strategy).join(", ")}`,
    );
    return;
  }
  const { node, tier } = match;
  result.locatorTiersUsed[action.id] = tier;
  switch (action.type) {
    case "click":
      await node.click();
      break;
    case "dblclick":
      await node.dblclick();
      break;
    case "fill":
      if (
        await node.evaluate(
          (el) =>
            el.hasAttribute("contenteditable") || el.hasAttribute("data-mask"),
        )
      ) {
        await node.fill("");
        await node.pressSequentially(action.value ?? "");
      } else {
        await node.fill(action.value ?? "");
      }
      break;
    case "select":
      await node.selectOption(action.value ?? "");
      break;
    case "check":
      await node.setChecked(action.value !== "false");
      break;
    case "press":
      await node.press(action.key ?? "Enter");
      break;
  }
}

async function replay(
  browser: Browser,
  bundle: ReproBundle,
  options: Options,
  index: number,
): Promise<PerRun> {
  const result = emptyRun();
  const start = Date.now();
  const entry = target(bundle.meta.url, bundle.meta.url, options.targetUrl);
  const seq = sequencer(bundle.networkStubs);
  const dir = options.artifactsDir
    ? join(options.artifactsDir, "run-" + (index + 1))
    : undefined;
  if (dir) await mkdir(dir, { recursive: true });

  const context = await browser.newContext({
    viewport: bundle.meta.viewport,
    deviceScaleFactor: bundle.meta.deviceScaleFactor,
    locale: bundle.meta.locale,
    timezoneId: bundle.meta.timezone,
    userAgent: bundle.meta.userAgent,
    reducedMotion: "reduce",
    serviceWorkers: options.mode === "verify-live" ? "allow" : "block",
    storageState: options.storageState,
    permissions: [],
    recordVideo: dir && index === 0 ? { dir } : undefined,
  });

  let page: Page | undefined;
  try {
    if (dir) {
      await context.tracing.start({ screenshots: true, snapshots: true });
    }
    await context.addInitScript({
      content: buildInitScript({
        seed: bundle.meta.randomSeed,
        origin: new URL(entry).origin,
        state: bundle.initialState,
      }),
    });

    let pending = 0;
    let lastNetwork = Date.now();
    let crash = false;
    let authDocument = false;
    let guardFailure = false;

    // Playwright continues browser redirects internally. Hosted runs must
    // authorize each destination before connecting, including after redirects.
    const forward = async (route: Route) => {
      if (!options.guardUrl) return route.continue();
      const response = await route.fetch({
        maxRedirects: 0,
        timeout: options.timeouts?.navigation ?? 15000,
      });
      try {
        if (
          [301, 302, 303, 307, 308].includes(response.status()) &&
          response.headers().location
        ) {
          const next = new URL(
            response.headers().location,
            route.request().url(),
          );
          await options.guardUrl(next.href);
          if (
            route.request().isNavigationRequest() &&
            /\/login(?:\/|$)/i.test(next.pathname)
          ) {
            authDocument = true;
            await route.fulfill({
              status: 401,
              contentType: "text/plain",
              body: "Sign-in required",
            });
            return;
          }
          throw new Error(
            "Hosted replay requires the final destination URL for redirects",
          );
        }
        await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    };
    if (options.guardUrl) {
      await context.routeWebSocket("**/*", (socket) => {
        result.warnings.push("Hosted replay blocked an unsupported WebSocket");
        socket.close();
      });
    }
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      pending++;
      try {
        if (url.startsWith("data:") || url.startsWith("blob:")) {
          await route.continue();
          return;
        }
        const to = webUrl(url);
        await options.guardUrl?.(url);
        if (trackerHost.test(to.hostname)) {
          await route.fulfill({ status: 204 });
          return;
        }
        if (
          request.isNavigationRequest() &&
          request.resourceType() === "document" &&
          to.href === entry &&
          options.mode === "reproduce" &&
          bundle.document.ssrHint &&
          bundle.document.htmlSnapshot
        ) {
          await route.fulfill({
            contentType: "text/html",
            body: bundle.document.htmlSnapshot,
          });
          return;
        }
        if (!["fetch", "xhr"].includes(request.resourceType())) {
          await forward(route);
          return;
        }
        if (
          options.mode === "verify-live" &&
          to.origin === new URL(entry).origin &&
          !options.stubPrefixes?.some((p) => to.pathname.startsWith(p))
        ) {
          await forward(route);
          return;
        }
        const stub = await seq.take(request.method(), url, request.postData());
        if (!stub) {
          result.unmatchedRequests.push(request.method() + " " + to.pathname);
          await route.abort();
          return;
        }
        if (stub.failed) {
          await route.abort("failed");
          return;
        }
        const headers = sanitizeHeaders(
          stub.headers,
          await request.headerValue("origin"),
        );
        if (options.preserveTiming !== false) {
          await pause(Math.min(1500, Math.max(0, stub.latencyMs)));
        }
        if (
          options.guardUrl &&
          [301, 302, 303, 307, 308].includes(stub.status) &&
          Object.keys(headers).some((key) => key.toLowerCase() === "location")
        ) {
          throw new Error(
            "Recorded redirect cannot be served in hosted replay",
          );
        }
        await route.fulfill({
          status: stub.status,
          headers,
          body: stub.body ?? "",
        });
      } catch (error) {
        if (!context.pages().length) return;
        guardFailure = true;
        result.warnings.push(String(error));
        await route.abort().catch(() => {});
      } finally {
        pending--;
        lastNetwork = Date.now();
      }
    });

    page = await context.newPage();
    page.setDefaultTimeout(options.timeouts?.action ?? 8000);
    page.setDefaultNavigationTimeout(options.timeouts?.navigation ?? 15000);
    if (options.clock !== false) {
      await page.clock.install({ time: new Date(bundle.meta.clockSeed) });
    }
    page.on("crash", () => {
      crash = true;
    });
    page.on("websocket", () => {
      result.warnings.push("WebSocket traffic is unreplayable");
    });
    page.on("pageerror", (error) => {
      result.consoleErrors.push(error.stack ?? error.message);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") result.consoleErrors.push(msg.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) {
        const req = response.request();
        if (req.resourceType() === "document" && response.status() === 401) {
          authDocument = true;
        }
        if (["fetch", "xhr"].includes(req.resourceType())) {
          result.failedRequests.push({
            method: req.method(),
            path: new URL(response.url()).pathname,
            status: response.status(),
          });
        }
      }
    });

    await page.goto(entry, { waitUntil: "domcontentloaded" });
    const settle = async (quiet: number, limit: number) => {
      const begin = Date.now();
      lastNetwork = Math.max(lastNetwork, begin);
      do {
        await pause(40);
      } while (
        (pending > 0 || Date.now() - lastNetwork < quiet) &&
        Date.now() - begin < limit
      );
    };
    await settle(300, 5000);

    const isAuthWall = async () =>
      authDocument ||
      (/\/login(?:\/|$)/i.test(new URL(page!.url()).pathname) &&
        !/\/login(?:\/|$)/i.test(new URL(entry).pathname)) ||
      (!bundle.actions.some((a) => a.secret) &&
        (await page!.locator("input[type=password]:visible").count()) > 0);

    const stopId =
      bundle.failureOracle.failurePointActionId ?? bundle.actions.at(-1)!.id;
    let reachedStop = false;
    let lastObs: Awaited<ReturnType<typeof observe>> | undefined;

    for (const [idx, action] of bundle.actions.entries()) {
      result.failedStepId = action.id;
      if (await isAuthWall()) {
        result.issue = "AUTH_REQUIRED";
        break;
      }
      await perform(page, action, result, options, bundle);
      if (result.issue) {
        if (
          options.mode === "reproduce" &&
          reachedStop &&
          lastObs?.hit &&
          result.issue === "LOCATOR_DRIFT"
        ) {
          result.issue = undefined;
          delete result.failedStepId;
          result.warnings.push(
            `Skipped post-failure step ${action.id} after oracle hit`,
          );
          break;
        }
        if (dir) {
          const path = join(dir, "unresolved-step.jpg");
          await page.screenshot({ path, type: "jpeg", quality: 60 });
          result.artifacts.push(path);
        }
        break;
      }
      result.stepsCompleted++;
      options.onProgress?.(idx + 1, bundle.actions.length);
      await settle(150, 3000);
      if (dir) {
        const path = join(dir, "step-" + (idx + 1) + ".jpg");
        await page.screenshot({ path, type: "jpeg", quality: 60 });
        result.artifacts.push(path);
      }
      lastObs = await observe(
        page,
        bundle.failureOracle,
        result.consoleErrors,
        result.failedRequests,
      );
      if (action.id === stopId) {
        reachedStop = true;
        if (options.mode !== "reproduce") await pause(2000);
        if (dir) {
          const path = join(dir, "failure-point.png");
          await page.screenshot({ path });
          result.artifacts.push(path);
          result.failureScreenshot = path;
        }
        if (options.mode !== "reproduce") break;
      }
    }

    if (!result.issue && (await isAuthWall())) result.issue = "AUTH_REQUIRED";
    if (crash || guardFailure) result.issue = "INFRA_ERROR";
    if (!result.issue) {
      delete result.failedStepId;
      Object.assign(
        result,
        await observe(
          page,
          bundle.failureOracle,
          result.consoleErrors,
          result.failedRequests,
        ),
      );
      if (
        options.mode !== "reproduce" &&
        (!reachedStop || result.unmatchedRequests.length)
      ) {
        result.issue = "INFRA_ERROR";
      }
    }
  } catch (error) {
    result.issue = "INFRA_ERROR";
    result.warnings.push(String(error));
  } finally {
    result.warnings.push(...seq.warnings);
    if (result.unmatchedRequests.length) {
      result.warnings.push("Unmatched API requests reduced replay confidence");
    }
    result.consumed = seq.consumed;
    if (dir) {
      const path = join(dir, "trace.zip");
      await context.tracing
        .stop({ path })
        .then(() => result.artifacts.push(path))
        .catch((e) => result.warnings.push(String(e)));
    }
    const video = page?.video();
    await context.close();
    if (video) result.artifacts.push(await video.path());
    result.outcome = result.issue ?? (result.hit ? "hit" : "miss");
    result.durationMs = Date.now() - start;
  }
  return result;
}

export async function runBundle(
  input: unknown,
  options: Options,
): Promise<RunResult> {
  const bundle = ReproBundle.parse(input);
  const bundleHash = createHash("sha256")
    .update(JSON.stringify(bundle))
    .digest("hex");
  const runs = options.runs ?? 3;
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) {
    throw new Error("runs must be between 1 and 10");
  }
  if (options.mode !== "reproduce") {
    if (!options.targetUrl) {
      throw new Error("Verification requires a patched target URL");
    }
    const baseline = options.baseline;
    if (
      !baseline ||
      baseline.bundleHash !== bundleHash ||
      baseline.status !== "REPRODUCED" ||
      baseline.perRun.length < 3 ||
      !baseline.perRun.every((r) => r.hit && !r.issue)
    ) {
      throw new Error(
        "Verification requires a matching REPRODUCED baseline with three hits",
      );
    }
  }

  const execute = (browser: Browser) =>
    Promise.all(
      Array.from({ length: runs }, (_, i) =>
        replay(browser, bundle, options, i).catch((err) => ({
          ...emptyRun(),
          issue: "INFRA_ERROR" as const,
          outcome: "INFRA_ERROR",
          warnings: [String(err)],
        })),
      ),
    );

  let browser: Browser | undefined;
  let perRun: PerRun[];
  try {
    browser =
      options.browser ??
      (await chromium.launch({ headless: options.headless ?? true }));
    perRun = await execute(browser);
  } catch (err) {
    perRun = [
      {
        ...emptyRun(),
        issue: "INFRA_ERROR",
        outcome: "INFRA_ERROR",
        warnings: [String(err)],
      },
    ];
  } finally {
    if (!options.browser) await browser?.close();
  }

  const result: RunResult = {
    bundleHash,
    status: classify(options.mode, perRun),
    perRun,
    artifacts: perRun.flatMap((r) => r.artifacts),
    warnings: [...new Set(perRun.flatMap((r) => r.warnings))],
  };

  const before = options.baseline?.perRun[0]?.failureScreenshot;
  const after = perRun[0]?.failureScreenshot;
  if (options.mode !== "reproduce" && options.artifactsDir && before && after) {
    try {
      result.artifacts.push(
        ...(await compareScreens(before, after, options.artifactsDir)),
      );
    } catch (error) {
      result.warnings.push("Screenshot comparison: " + String(error));
    }
  }

  if (options.artifactsDir) {
    await mkdir(options.artifactsDir, { recursive: true });
    await writeFile(
      join(options.artifactsDir, "result.json"),
      JSON.stringify(result, null, 2),
    );
  }
  return result;
}
