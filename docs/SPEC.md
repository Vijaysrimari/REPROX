ReproBox: Agent Build Specification
Single source of truth for the coding agent. Copy Part 16 into CLAUDE.md / AGENTS.md at the repo root.

0. How to Use This Document
Initialize the repo (Part 1), save this file as docs/SPEC.md, and copy Part 16 into CLAUDE.md at the repo root.

Start the coding agent in the repo root with this kickoff prompt:

Read docs/SPEC.md completely before writing code. Build ReproBox milestone by milestone as defined in Part 14. Do not start a milestone until the previous gate passes. After each milestone: run its gate commands, commit, tag, and update PROGRESS.md. Ask me only when blocked by something outside the repo (accounts, keys, or a manual Chrome action). When a library API is uncertain, read the installed version's docs or types instead of guessing.

Handle only the human-only steps listed in Part 1.

1. Build Environment
Run a coding agent with local shell access (e.g., Claude Code CLI) inside the repo directory. Local execution is required to run real Chromium with an unpacked extension, bind fixed localhost ports, and test the extension manually.

Requirement	Value
OS	macOS, Linux, or Windows 11 with WSL2 Ubuntu (keep repo on WSL filesystem, not /mnt/c)
Node	22 LTS
Package manager	pnpm 9+
Browser	Chrome stable (manual extension testing) + Playwright Chromium (pnpm exec playwright install chromium --with-deps)
Docker	Docker Desktop (required from M6)
Free ports	4000 (demo-shop buggy), 4001 (demo-shop fixed), 4002 (demo-shop drifted), 5173 (web dev), 8787 (server)
Repo	~/projects/reprobox, git init, branch main
Secrets: Store only in a git-ignored .env; commit .env.example. Never provide production credentials to the agent. Optional: GEMINI_API_KEY.

Human-only steps (agent must stop and ask):

Load the unpacked extension in Chrome once and confirm it records.

Create the hosting account (Railway, Fly.io, or Render) and supply the deploy token when deploying.

2. Product Contract
One-liner: A non-technical user records a web bug on any site; ReproBox replays it deterministically, shrinks it to a minimal Playwright test, and verifies fixes with an honest verdict.

Core loop (Tier 1 — must be flawless):
Record → Scrub → Bundle → Reproduce (stubbed) → Prune → Export repro.spec.ts → Verify-Fix → Verdict

Honest scope (document in README):

Targets frontend-observable failures. Stubbing a recorded 500 proves the frontend handles the error, not that the backend is fixed (use Verify-Live for backend fixes).

Supported: Open shadow DOM, same-origin iframes (best effort), fetch/XHR APIs, GraphQL over POST.

Not supported in v1 (detected and labeled, never silently failed): Closed shadow roots and cross-origin iframes (UNSUPPORTED_FRAME), WebSockets/SSE/sendBeacon (logged as unreplayable), canvas/WebGL interactions, file uploads, and pages behind a login wall without a supplied storageState (AUTH_REQUIRED).

Static assets load live in Reproduce mode, so frontend deployments between capture and replay can cause asset drift; document this limitation.

Release criteria:

Demo-shop buggy build → REPRODUCED 3/3 from an extension-made bundle; fixed build → VERIFIED_FIXED; drifted build → LOCATOR_DRIFT; silent-bug scenario → REPRODUCED via DOM assertion.

Scrubber leak test: zero seeded secrets survive anywhere in an exported bundle.

Exported repro.spec.ts fails on the buggy build and passes on the fixed build under plain npx playwright test.

Pruner reduces demo recordings by at least 50% of steps.

Real-world benchmark suite is measured and published with sample sizes (never invent numbers).

Fresh clone → working demo in under 3 minutes.

pnpm test, pnpm e2e, and CI are green.

3. Repo Layout & Tooling
Plaintext
reprobox/
  CLAUDE.md  PROGRESS.md  .env.example  .gitignore
  docs/SPEC.md
  packages/shared/src/   schema.ts scrub.ts normalize.ts status.ts migrate.ts index.ts
  packages/replay/src/   engine.ts stubs.ts locators.ts oracle.ts determinism.ts
                         classify.ts prune.ts spec-export.ts artifacts.ts index.ts
  apps/extension/        manifest.json vite.config.ts
                         src/{main-world,content,overlay,background,popup,options}/
  apps/server/src/       app.ts routes/ queue.ts db/ ssrf.ts storage.ts gemini.ts
  apps/web/src/          pages/ components/ api.ts
  apps/cli/src/index.ts
  apps/demo-shop/        server/ web/
  e2e/                   full-loop Playwright tests
  fixtures/              golden .repro bundles + secret fixtures
  benchmarks/            real-apps/
  Dockerfile  docker-compose.yml  .github/workflows/ci.yml
Tooling decisions:

TypeScript strict, ESM everywhere, pnpm -r workspaces (no Turborepo).

Vitest (unit), Playwright Test (e2e), ESLint + Prettier, fast-check (property tests).

Install the latest stable Playwright, then pin that exact version across all packages, the generated spec's package.json, and the Docker image tag. Verify page.clock, launchPersistentContext, and route against the installed version's docs/types.

Extension build: Plain Vite multi-entry build with a static manifest.json copied by a tiny plugin. Do not use @crxjs/vite-plugin.

Root scripts: dev, build, test, e2e, demo (starts demo-shop on 4000, 4001, 4002), bench, lint, typecheck.

4. Shared Package (packages/shared)
Every boundary (extension export, server upload, CLI load) validates with Zod. All schemas use .strict() with size caps. Write and test this package first.

TypeScript
export const Locator = z.discriminatedUnion('strategy', [
  z.object({ strategy: z.literal('testid'), value: z.string() }),
  z.object({ strategy: z.literal('role'), role: z.string(), name: z.string().optional() }),
  z.object({ strategy: z.literal('label'), value: z.string() }),
  z.object({ strategy: z.literal('placeholder'), value: z.string() }),
  z.object({ strategy: z.literal('id'), value: z.string() }),
  z.object({ strategy: z.literal('text'), value: z.string(), tag: z.string().optional() }),
  z.object({ strategy: z.literal('css'), value: z.string() }),
]);

export const Action = z.object({
  id: z.string(),                       // act_1, act_2 ...
  ts: z.number(),                       // ms since recording start
  type: z.enum(['click', 'dblclick', 'fill', 'select', 'check', 'press', 'navigate']),
  locators: z.array(Locator).max(5),    // ordered best-first, each unique at record time
  value: z.string().optional(),         // scrubbed typed/selected value
  key: z.string().optional(),           // for press: Enter, Escape, Tab
  url: z.string().optional(),           // for navigate
  frame: z.object({ chain: z.array(z.string()), supported: z.boolean() }).optional(),
  shadowPath: z.array(z.string()).optional(),
  fingerprint: z.object({ tag: z.string(), text: z.string().optional(), role: z.string().optional() }),
  secret: z.boolean().optional(),       // value is a fake for a sensitive field
});

export const StubEntry = z.object({
  status: z.number(),
  headers: z.record(z.string()),
  body: z.string().nullable(),
  bodyEncoding: z.enum(['utf8', 'omitted']),
  latencyMs: z.number(),
  failed: z.boolean().optional(),
  triggeredBy: z.string().optional(),   // action id
});

export const NetworkStub = z.object({
  key: z.string(),                      // 'POST /api/coupons/apply#a1b2c3d4e5f6'
  method: z.string(),
  urlPattern: z.string(),
  sequence: z.array(StubEntry).min(1),
});

export const FailureOracle = z.object({
  signature: z.string().optional(),     // normalized console/page error
  failedRequests: z.array(z.object({ method: z.string(), path: z.string(), status: z.number() })),
  domAssertion: z.object({
    locators: z.array(Locator),
    kind: z.enum(['badText', 'blank']),
    observedText: z.string().optional(),
    expectedText: z.string().optional(),
  }).optional(),
  failurePointActionId: z.string().optional(), // action after which the failure first appears
});

export const ReproBundle = z.object({
  schemaVersion: z.literal('1.0.0'),
  meta: z.object({
    url: z.string().url(),
    viewport: z.object({ width: z.number(), height: z.number() }),
    deviceScaleFactor: z.number(),
    userAgent: z.string(),
    locale: z.string(),
    timezone: z.string(),
    capturedAt: z.string().datetime(),
    clockSeed: z.number(),
    randomSeed: z.number(),
    redactionCount: z.number(),
    authMode: z.enum(['none', 'storageState']),
    tester: z.object({ note: z.string().max(500).optional() }).optional(),
  }),
  initialState: z.object({
    localStorage: z.record(z.string()),
    sessionStorage: z.record(z.string()),
    cookieNames: z.array(z.string()),
  }),
  document: z.object({
    url: z.string(),
    htmlSnapshot: z.string().nullable(),
    ssrHint: z.boolean(),
  }),
  actions: z.array(Action).min(1).max(300),
  networkStubs: z.array(NetworkStub),
  unreplayable: z.array(z.object({ kind: z.enum(['websocket', 'sse', 'beacon']), url: z.string() })),
  failureOracle: FailureOracle,
}).strict();
Additional shared modules:

Status enum (status.ts): REPRODUCED, FLAKY, NOT_REPRODUCED, VERIFIED_FIXED, PARTIAL_FIX, LOCATOR_DRIFT, AUTH_REQUIRED, UNSUPPORTED_FRAME, INFRA_ERROR.

Migration (migrate.ts): migrate(bundle) keyed on schemaVersion (identity for 1.0.0 so v2 slots in cleanly).

Normalizers (normalize.ts — used identically by extension, replay, and generated spec):

normalizeUrl: lowercase host, sort query keys, drop volatile params (_, _t, t, ts, timestamp, nonce, cb, cachebust, rand), preserve path case.

normalizeBody: parse JSON, sort keys, replace UUIDs, ISO timestamps, and epoch-millisecond numbers with placeholders, then sha256(...).slice(0, 12). For GraphQL, key on operationName + normalized variables.

stubKey(method, url, body) → "METHOD /path#hash" (omit #hash for bodiless requests).

normalizeSignature(msg): strip URLs, file:line:col, hex/hash chunk names (e.g., main.a1b2c3.js), and numeric IDs, then collapse whitespace.

Tests: Schema accepts golden bundles and rejects mutations (extra keys, missing locators, oversize); normalizers stay stable under reordered keys and volatile params.

5. Scrubber (packages/shared/src/scrub.ts)
A pure module invoked locally by the extension at ingest time (so raw secrets never touch IndexedDB) and by the server in detect-only audit mode.

Coverage: Request/response headers, request/response bodies (JSON deep-walk + text regex), URLs (query values and token-like path segments), typed input values, storage snapshots, console messages/stack traces, and the HTML snapshot (input value attributes, embedded JSON state, CSRF meta tags).

Detectors:

Header deny-list: authorization, proxy-authorization, cookie, set-cookie, x-api-key, x-auth-*, x-csrf-token.

JWT & Bearer: eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*; Bearer <token>.

Provider keys: AKIA[0-9A-Z]{16}, sk-..., sk_live_..., ghp_..., xox[baprs]-..., AIza....

Key-name rule: Values under keys matching /pass(word)?|secret|token|api[-_]?key|auth|cookie|session|csrf|otp|pin|cvv|card|ssn/i.

PII patterns: 13–19 digit Luhn-valid cards; emails; phone numbers (E.164 and Indian 10-digit starting 6–9); 12-digit Aadhaar pattern; PAN ([A-Z]{5}\d{4}[A-Z]).

Sensitive inputs: input[type=password] and fields with autocomplete matching cc-*, one-time-code, or current-password.

Format-preserving tokenization:

fake = HMAC(bundleSalt, original) formatted in the original shape: same length/charset for tokens; JWT with matching segment lengths; email as u<8hex>@example.test; phone with same digit count; card as an explicitly masked [card:<HMAC fragment>] string.

Identical secrets map consistently across requests, responses, URLs, and storage so body hashes and token round-trips still match during replay.

bundleSalt is random per recording, kept strictly in memory, and discarded after export so fakes cannot be reversed or brute-forced.

Idempotence: Fakes carry detector-skipping sentinels (JWT payload contains {"rb":1}, emails use example.test, cards use explicitly masked strings). scrub(scrub(x)) === scrub(x) must pass as a property test.

redactionCount: count of distinct secrets replaced (displayed in UI as "N secrets redacted locally").

Server audit: Run detect-only on upload; reject the bundle with a clear error if any high-confidence secret survives (unmarked JWT, any detected Luhn-valid card number (including prefix 400000), provider key).

Non-negotiable tests:

fixtures/secrets.json containing at least 40 seeded secrets across headers, bodies, URLs, storage, console text, and HTML. Assert zero survive in JSON.stringify(scrubbedBundle).

fast-check property tests verifying determinism, idempotence, and shape preservation.

6. Chrome Extension (Manifest V3 — apps/extension)
Manifest essentials:

minimum_chrome_version: "111".

permissions: activeTab, scripting, storage, tabs, alarms.

host_permissions: ["<all_urls>"] (document broad-permission rationale in README; hooks remain dormant unless recording).

Two content scripts on <all_urls>, run_at: "document_start", all_frames: true: main-world.js ("world": "MAIN") and content.js (isolated).

Background module service worker + toolbar popup + options page.

Architecture & plumbing:

MAIN → isolated content script via CustomEvent on document carrying a JSON string; validate every incoming message with a schema.

Content script → service worker via chrome.runtime.sendMessage; worker persists events to IndexedDB in chunks (survives worker eviction; 50 MB cap).

Because the popup closes on page click, render recording controls in an in-page overlay inside a closed shadow root attached to documentElement: red indicator, step counter, Stop, Mark as wrong, Cancel. Exclude all overlay events from capture. Popup handles only Start, Preview, Download, and Upload.

Store { tabId, recording, startedAt, clockSeed, randomSeed, bundleSalt } in chrome.storage.session. Keep the worker alive during recording with a long-lived port from the content script plus a 30 s chrome.alarms tick. Set badge to REC.

Start behavior: Default to "Reload page and record from the start" so initial requests are captured. MAIN hooks install at document_start, buffer briefly until the content script signals recording: false, and drop the buffer if idle.

MAIN-world hooks:

fetch: Wrap and record method, absolute URL, request headers, request body (string up to 256 KB; FormData as key summary; binary skipped with size note). Call res.clone() and read text only for JSON/text/XML/HTML/JS content types up to 512 KB (skip text/event-stream). Capture status, headers, body, and duration. Record network failures with failed: true. Return the original response untouched.

XMLHttpRequest: Patch open, send, setRequestHeader; capture on loadend (responseText, or response when responseType === 'json').

Errors: Hook console.error, console.warn (include Error.stack), window error, and unhandledrejection.

Unreplayable: Record URLs only for WebSocket, EventSource, and navigator.sendBeacon.

Content-script action recorder:

Capture-phase listeners on document: click, dblclick, input (debounced; flush final value on change, blur, submit, or next action), change (select, checkbox, radio), keydown (Enter, Escape, Tab), and submit. Track SPA navigation by patching history.pushState/replaceState and listening to popstate.

Ignore event.isTrusted === false and overlay events.

Target resolution: event.composedPath()[0], climbing to the nearest interactive ancestor (button, a, input, select, [role=button], label control, summary).

Locator ladder (keep unique tiers within root, max 5, best first):

data-testid / data-test / data-cy / data-qa

role + accessible name (via dom-accessibility-api + lightweight implicit-role map)

label

placeholder

Stable id (skip auto-generated IDs like :r1:, 8+ hex chars, 4+ digits)

Visible text (up to 60 chars, with tag)

Short CSS path (up to 4 levels, stable attributes only, no utility classes, nth-child last resort)

Also store fingerprint and shadowPath for open shadow roots. Mark cross-origin iframe actions with frame.supported = false.

Mark as wrong: Pick mode highlights hovered elements; clicking stores domAssertion (badText with observedText and optional expectedText, or blank) to catch silent UI bugs.

Start snapshot: Scrubbed localStorage/sessionStorage, cookie names only, viewport, DPR, locale, timezone, clockSeed = Date.now(), random randomSeed, and document HTML via fetch(location.href, { credentials: 'include' }) (up to 1 MB, scrubbed; set ssrHint = true if HTML contains __NEXT_DATA__, __NUXT__, or __INITIAL_STATE__).

Stop: Service worker groups requests into keyed FIFO sequences via shared stubKey, derives failureOracle (first normalized error signature, failed requests with status 400 or higher, failurePointActionId matching the action window of the first error), validates via Zod, and renders the popup preview (steps, requests, errors, redaction count) with Download, Upload, and Copy link.

Privacy boundary: No video, no chrome.debugger, and no screenshots inside the extension.

Extension E2E recipe: Launch Chromium via chromium.launchPersistentContext(userDataDir, { channel: 'chromium', args: ['--disable-extensions-except=<dist>', '--load-extension=<dist>'] }), read the extension ID from the service worker URL, and drive chrome-extension://<id>/popup.html to Record and Stop.

7. Replay Engine (packages/replay)
TypeScript
runBundle(bundle, {
  mode: 'reproduce' | 'verify-stubbed' | 'verify-live',
  targetUrl?,
  runs = 3,
  headless = true,
  storageState?,
  artifactsDir,
  timeouts,
}) => Promise<RunResult>
RunResult: { status, perRun: [{ outcome, oracleParts, stepsCompleted, failedStepId, locatorTiersUsed, consoleErrors, failedRequests, unmatchedRequests, durationMs }], artifacts, warnings }.

Per-run execution (fresh BrowserContext per run; 3 runs execute in parallel contexts):

Context options: Recorded viewport, DPR, locale, timezone, reducedMotion: 'reduce', serviceWorkers: 'block' in stubbed modes, no permissions, optional storageState. Enable tracing (screenshots + snapshots). Record video for run 1 only.

Init scripts: Seeded Math.random (mulberry32 from randomSeed), seeded crypto.randomUUID, CSS disabling animations/transitions/caret, preloaded localStorage/sessionStorage, and page.clock.install({ time: clockSeed }) (allow time to flow unless configured otherwise).

Routing (context.route('**/*')):

Main document: in reproduce mode (and standalone spec runs against the recorded origin), fulfill with htmlSnapshot if ssrHint && htmlSnapshot; otherwise continue (so verify-stubbed loads patched HTML).

fetch/XHR: resolve via stub lookup.

Scripts, styles, images, fonts: continue live (reproduce and verify-stubbed).

Third-party analytics/ads/trackers (deny-list): fulfill 204.

WebSockets: log warning as unsupported.

Stub lookup: Compute stubKey(method, url, body). Serve the key's FIFO sequence in order; once exhausted, repeat the last entry and log it. On miss, fall back to method + path (ignoring body) and log the fallback tier. If still unmatched, abort, record in unmatchedRequests, and emit a low-confidence warning.

Fulfill: Use recorded status, headers (strip content-encoding/content-length; echo access-control-allow-origin + access-control-allow-credentials for cross-origin calls), body, and delay min(latencyMs, 1500) (preserveTiming default on) to preserve race-condition timing.

Verify-Live: Pass API calls through to the live patched backend; keep third-party hosts stubbed; support --stub-prefix to pin specific prefixes.

Navigate: goto(meta.url) (reproduce) or targetUrl + originalPath + originalQuery (verify), wait for domcontentloaded, then custom settle (no pending routed requests for 300 ms, max 5 s).

Action loop:

Locator resolver: Try locator tiers in order; accept a tier only when locator.count() === 1 (8 s budget per action). Record tier used. If none resolves, end with LOCATOR_DRIFT, step screenshot, and tiers tried.

Execute click, dblclick, fill (pressSequentially for masked/contenteditable inputs), selectOption, check, press, or goto.

Settle after each action (pending stubbed requests resolved + 150 ms DOM quiet, max 3 s), take step screenshot (JPEG q60), and poll the oracle.

Any action with frame.supported === false ends the run with UNSUPPORTED_FRAME.

Oracle collection: Capture pageerror, console (error), crashes, routed API response statuses, and domAssertion (visible text matches observedText, or empty body text for blank). Compare normalized signatures (exact match, substring fallback) and failedRequests by method + pathname + status.

Run outcome: Counts as a hit only if all required oracle parts appear: signature (if captured), domAssertion (if marked), and failedRequests (only when neither of the first two exists).

Verdict classifier (classify.ts — pure, table-tested function):

Mode	Condition	Status
reproduce	3/3 hits	REPRODUCED
reproduce	1/3 or 2/3 hits	FLAKY
reproduce	0/3 hits, all steps completed	NOT_REPRODUCED
Any	Steps incomplete, UI element not found	LOCATOR_DRIFT
Any	Login-wall heuristic (redirect to /login, unexpected password field, 401 on document)	AUTH_REQUIRED
Any	Action inside unsupported frame	UNSUPPORTED_FRAME
Any	Timeout, DNS error, unreachable host, browser crash	INFRA_ERROR
verify	Baseline was REPRODUCED, patched target reaches failure point 3/3, zero oracle hits in 2 s observation window, page not blank	VERIFIED_FIXED
verify	Some oracle parts remain or only some runs hit	PARTIAL_FIX
Baseline guard: Verify requires an existing REPRODUCED baseline (auto-run on server upload; stored as <bundle>.baseline.json by CLI). Refuse verification with a clear message if missing—never emit a green verdict without a prior red.

Verify stop boundary: Stop after the baseline's failurePointActionId plus the 2 s observation window (post-failure steps may validly differ after a fix).

Artifacts: Playwright trace zip, per-step screenshots, run-1 video, JSON result, and (for Verify) before/after screenshots with a pixelmatch diff image.

Tests: Unit tests for stub sequencer, locator ladder (fixture HTML), signature normalizer, and classifier table; integration tests against demo-shop.

8. Pruner, Spec Exporter, and CLI
Pruner (packages/replay/src/prune.ts)
Static filter: Drop scroll, hover, and focus-only events; merge consecutive fill actions on the same locator; preserve every click.

Truncate: Cut all actions after failurePointActionId.

ddmin (Zeller's delta debugging): Trial replays run in reproduce mode (1 run per trial, 2 contexts in parallel). Accept a removal only if the exact normalized signature and required oracle parts still fire and all remaining steps resolve. Budget: 20 replays or 90 s, whichever hits first.

Confirm: Verify pruned sequence 3/3. Fall back to Stage 2 if confirmation fails.

Rebuild stubs: Keep only stub entries actually consumed during the confirmed run to preserve FIFO alignment.

Report: { before, after, replays, durationMs } (displayed as "14 → 4 steps").

Spec Exporter (packages/replay/src/spec-export.ts)
Emits repro.spec.ts, fixtures/*.json, playwright.config.ts, package.json (pinned Playwright version), and a short README.

Standalone: Inlines a ~40-line stubApi helper whose key calculation is copied from shared at build time so keys never drift, plus seeded RNG/clock setup. Uses the highest-tier locator resolved during baseline (getByTestId / getByRole / getByLabel / getByText), listing fallback tiers as comments.

Parameterizes origin via const BASE = process.env.BASE_URL ?? '<recorded origin>'.

Healthy-behavior assertions: Asserts no pageerror matching the signature, page is not blank, and domAssertion bad text is absent (and expectedText visible if set)—so the test fails on buggy builds and passes on fixed builds.

Self-check: Runs the generated spec against the original target and requires failure containing the signature; with --check-against <fixedUrl>, also requires a pass. Writes results to export-manifest.json; marks failed self-checks UNVERIFIED with diagnostics.

CLI (apps/cli, commander)
Bash
reprobox run <file.repro> [--headed] [--runs 3] [--out dir] [--json]
reprobox verify <file.repro> --url <patched> [--live] [--storage-state file] [--out dir] [--json]
reprobox prune <file.repro> [-o pruned.repro]
reprobox export <file.repro> [--out dir] [--check-against <url>]
reprobox inspect <file.repro>          # summary + redaction audit
reprobox upload <file.repro> --server <url>
Exit codes (CI-friendly): 0 expected outcome (run → REPRODUCED, verify → VERIFIED_FIXED), 1 unexpected (NOT_REPRODUCED, FLAKY, PARTIAL_FIX), 2 (LOCATOR_DRIFT, AUTH_REQUIRED, UNSUPPORTED_FRAME), 3 INFRA_ERROR, 4 invalid bundle.

Local CLI verify is the primary path for localhost targets. Document pnpm dlx or npx github:<user>/reprobox unless published to npm.

9. Server (apps/server)
Stack: Fastify 5, fastify-type-provider-zod, @fastify/cors, @fastify/rate-limit, @fastify/static (serves built dashboard), better-sqlite3 + drizzle-orm (committed migrations), p-queue, pino.

Endpoint	Behavior
POST /api/bundles	JSON up to 25 MB; Zod-validate, run scrub audit, store, enqueue baseline reproduce, return { id, shareToken, deleteToken, dashboardUrl }
GET /api/bundles, GET /api/bundles/:id	Metadata, steps before/after pruning, redaction count, baseline status
DELETE /api/bundles/:id	Requires deleteToken; deletes bundle and all artifacts
POST /api/bundles/:id/runs	Body { mode, targetUrl?, runs? } → 202 { runId }
POST /api/bundles/:id/prune	Enqueues a prune job
GET /api/runs/:id	Status (queued/running/done) and full RunResult
GET /api/runs/:id/events	SSE live progress (step n of m)
GET /api/runs/:id/artifacts/:name	Trace zip, screenshots, video, diff image
GET /api/bundles/:id/spec	Zip containing repro.spec.ts, fixtures, config, package.json
POST /api/bundles/:id/summary	Optional Gemini summary (cached per bundle)
GET /healthz	Liveness probe
Database tables:

bundles (id, title, url, created_at, expires_at, redaction_count, steps_original, steps_pruned, path, baseline_run_id, share_token_hash, delete_token_hash)

runs (id, bundle_id, mode, target_url, status, verdict, per_run_json, warnings_json, started_at, finished_at, error)

artifacts (id, run_id, kind, path, bytes)

share_links (token_hash, bundle_id, expires_at)

Storage & queue:

DATA_DIR (default /data): bundles/<id>.repro, runs/<runId>/.... Hourly cleanup deletes expired records (default TTL_DAYS=14).

In-process p-queue with concurrency 1 (configurable up to 2). Job timeouts: reproduce 90 s, verify 120 s, prune 180 s. Reuse one Chromium process with isolated contexts; kill browser on timeout. Refuse new jobs if free RAM is under 700 MB. Every job terminates in an explicit status.

Security:

SSRF guard (ssrf.ts): http/https only; resolve all A/AAAA records; block loopback, private ranges (10/8, 172.16/12, 192.168/16), link-local, CGNAT (100.64/10), IPv6 ULA/link-local, IPv4-mapped IPv6, and cloud metadata endpoints (169.254.169.254, metadata.google.internal). Re-check every routed request host and redirect inside Playwright (context.route). ALLOW_PRIVATE_TARGETS defaults to false (CLI allows local targets). Document DNS-rebinding mitigation via platform egress rules in README.

Browser isolation: Run Chromium as non-root pwuser with sandbox enabled (--ipc=host + Playwright Docker seccomp profile; only fall back to --no-sandbox if the host platform requires it, and document it).

Data safety: Never eval bundles; validate depth and size before parsing.

Access & limits: No user accounts in v1—access via unguessable ID + 128-bit shareToken; show deleteToken once. Rate limits: 30 uploads and 20 runs per hour per IP. CORS allows dashboard origin and chrome-extension://*. Never log bundle bodies (log IDs, sizes, statuses only).

Optional AI summary (gemini.ts) uses @google/genai, GEMINI_MODEL, temperature 0 and a 10 s timeout. Retry a provider HTTP 500, 502 or 503 once within the same deadline. Validate the result against { rootCauseHypothesis, evidence[], suggestedChecks[], fixStrategy, verification[] }. On failure return a null summary with a safe reason code and keep the local report available. Label AI output as a hypothesis. Require the management token to generate and cache an answer with a bundle. Warn that readers of the bundle can see it.

The Chrome DevTools panel accepts a recording from the inspected tab, a saved bundle or a snapshot of up to 20 network failures. AI requires an explicit click and a personal key held only in the open panel. Show the evidence before sending it to Google. Both clients limit evidence to diagnostic metadata such as action types, normalized route shapes, HTTP statuses, error classifications and input shape clues. Exclude raw input, page content, stacks, headers, bodies and full URLs. See [DevTools and release checks](DEVTOOLS.md).

10. Dashboard (apps/web)
Stack: React 18, Vite, Tailwind, React Router, TanStack Query, shiki (locally bundled syntax highlighting), zero runtime CDN dependencies. Light/dark themes, keyboard accessible, responsive to tablet width.

Pages:

/ — Drag-and-drop .repro uploader + recent bundle IDs stored in localStorage.

/b/:id — Bundle detail: status badge, "N secrets redacted locally" badge, step count (14 → 4), baseline verdict, tabs (Timeline, Network, Console, Spec, History).

/r/:id — Run detail: live SSE progress, per-run verdicts, warnings (unmatched requests, tier fallbacks), and downloadable artifacts.

/s/:token — Read-only shared bundle view.

Components:

Synchronized timeline: Single activeStep state; selecting a step scrolls the list, shows that step's screenshot, and filters console/network panels to its time window.

Network inspector: Scrubbed stubs with method, key, status, latency, and truncated copyable body preview.

Console panel: Highlighted normalized error signature.

Before/After panel: Baseline vs. patched failure-point screenshots with split slider, pixelmatch diff overlay, and oracle text diff (signature resolved, status changed).

Verify form: Target URL input, Stubbed/Live toggle, plus a "Testing localhost? Use the CLI" callout with a prefilled copyable command.

Downloads: .repro, repro.spec.ts zip, Playwright trace zip.

Status copy: Plain-language explanation and next action for every status (never display green unless VERIFIED_FIXED).

Developer report shows observations, replay status, investigation steps and verification guidance. Include copy, download and a link to the associated timeline step when available. Hide the "Explain with AI" action when GEMINI_API_KEY is unset or the view is read-only.

Empty, loading, and error states for every view.

11. Demo Shop (apps/demo-shop)
Controlled target app for tests and benchmarks. Single codebase serving three variants via VARIANT (launched together by pnpm demo):

Variant	Port	Purpose
buggy	4000	Original implementation of bugs A through E
fixed	4001	Patched implementation of all five workflows
drifted	4002	Fixed, with Apply button renamed and data-testid removed (triggers LOCATOR_DRIFT)
Design:

Backend: Fastify with in-memory state, POST /__reset, and COUPON_STATE=valid|expired (proves stubs reproduce an expired-coupon bug even after the live server flips to valid).

Frontend: Vite compiles separate original and patched React builds from the same source. Fastify serves each build with its own static assets. The drifted variant uses the patched build with a changed coupon locator. Open /scenarios for instructions.

User flow: Product list → product page → cart → checkout (coupon, address, pay). Includes a fake session token in localStorage and an Authorization header (exercises scrubber), a GraphQL POST /graphql product search (exercises operationName keys), a polling GET /api/stock?_t=<timestamp> (exercises volatile-param stripping), and request bodies with UUIDs/timestamps.

Bug A (console crash): POST /api/coupons/apply returns 500 { "error": "NullDiscountCalculation" } on an expired coupon; buggy UI reads data.discount.discountCents without checking res.ok, throwing TypeError and rendering a blank checkout. Fixed UI shows "Coupon expired".

Bug B (silent bug): Buggy total renders Total: $NaN after a quantity change with zero console errors—caught only via Mark as wrong domAssertion.

Bug C (search): The original substring filter treats repeated spaces literally. The patch trims and collapses whitespace on both sides of the comparison.

Bug D (shipping): The original rate lookup converts a ZIP code to a number, dropping the leading zero. The patch preserves all five characters to match the local 02 prefix.

Bug E (order history): The original sort compares formatted MM/DD/YYYY strings. The patch compares timestamps so orders crossing a year boundary appear in chronological order.

The original coupon component dereferences a missing discount during render. The patched component checks the response shape before using it. The original cart parses a formatted currency label when quantity changes. The patch calculates with integer cents. Both builds use the same API data and replay oracles.

Locator-tier coverage: Mix of controls with data-testid, role+name only, text only, an unstable auto-generated ID, and utility-class-only buttons.

Auth variant: ?auth=required redirects to /login (exercises AUTH_REQUIRED).

Golden bundles: Record each scenario via the extension E2E test and commit under fixtures/golden/*.repro alongside fixtures/golden/expected.json.

12. Testing & Benchmarks
Test layers:

Unit (Vitest): Schema, normalizers, scrubber (40-secret leak + property tests), stub sequencer, locator ladder, verdict classifier table, ddmin, and SSRF guard (blocked/allowed IP table).

Integration: Replay engine against all three demo-shop variants.

E2E (e2e/): Extension loaded in Chromium records demo-shop → run → prune → export → verify; run exported repro.spec.ts with plain npx playwright test against buggy (must fail) and fixed (must pass).

Fuzz: Malformed and oversize bundles must be cleanly rejected and never crash the server.

Golden expectations (asserted in CI):

Scenario	Expected Outcome
Bug A on buggy	REPRODUCED (3/3)
Bug A on fixed (verify-stubbed)	VERIFIED_FIXED
Bug A on drifted (verify-stubbed)	LOCATOR_DRIFT
Bug B (domAssertion) on buggy / fixed	REPRODUCED / VERIFIED_FIXED
Verify without baseline	Refused with clear message
Auth variant (?auth=required)	AUTH_REQUIRED
Bundle with seeded secret	Rejected by server audit
Real-world benchmark suite (benchmarks/real-apps, pnpm bench):

Run only against test-friendly apps or self-hosted open-source apps (respecting terms and rate limits): e.g., saucedemo.com, demo.playwright.dev/todomvc, practicesoftwaretesting.com, self-hosted RealWorld (Conduit), or pinned pre-fix / post-fix commits of open-source web apps (recording before an upstream fix and verifying VERIFIED_FIXED after).

Record verdict and failure-cause taxonomy (locator, stub-match, timing, auth, frame, ssr, asset-drift, other) into bench-results.json and a generated Markdown table.

CI (.github/workflows/ci.yml): Install with cache → lint → typecheck → unit tests → build → playwright install --with-deps chromium → e2e (new headless mode loads the extension) → upload traces on failure.

13. Deployment & Delivery
Dockerfile: Base [mcr.microsoft.com/playwright:v](https://mcr.microsoft.com/playwright:v)<PINNED>-noble; install pnpm; build shared, replay, server, and web; run as pwuser; ENV DATA_DIR=/data; EXPOSE 8787; healthcheck on /healthz. Deploy on Railway, Fly.io, or Render with persistent volume (1 GB+) and 2 GB RAM (1 GB minimum).

Env Var	Purpose
PORT	Default 8787
DATA_DIR	Persistent volume mount path
PUBLIC_URL	Base URL for share links
TTL_DAYS	Artifact retention (default 14)
MAX_CONCURRENCY	1 or 2
ALLOW_PRIVATE_TARGETS	false in production
GEMINI_API_KEY, GEMINI_MODEL	Optional AI summary
Public demo-shop: Deploy as a separate service if using a hosted dashboard, since a cloud worker cannot reach localhost.

Extension release: pnpm --filter extension build, zip dist as reprobox-extension.zip, configure options page default server URL, and document Load unpacked steps.

README: Pitch, 3-command quickstart, Mermaid architecture diagram, how it works, scope/limits, security model (local scrubbing, SSRF guard, TTL), benchmark results, CLI reference, and development guide.

Clean-room audit: Fresh clone in a new directory following only the README reaches a working local demo in under 3 minutes; verify links, extension install, and deployed endpoints.

14. Milestones & Gates
Do not begin a milestone until the previous gate passes.

Milestone	Deliverables	Gate (Must Pass to Continue)
M0 Scaffold	Monorepo, TS config, lint, Vitest, pinned Playwright, CI skeleton, CLAUDE.md, PROGRESS.md	pnpm lint, pnpm typecheck, and pnpm test pass on skeleton
M1 Shared	Zod schema, normalizers, scrubber, migrate, status enum	Unit tests green including 40-secret leak test and property tests
M2 Demo shop	3 variants (4000/4001/4002), Bug A & B, locator-tier coverage	pnpm demo serves all 3 ports; both bugs reproducible manually
M3 Extension	Hooks, recorder, locator ladder, overlay, popup, ingest scrubber, .repro export	Extension E2E produces schema-valid demo-shop bundle with 0 leaked secrets
M4 Replay engine	Stub sequencer, determinism, locator resolver, oracle, classifier, 3-run parallel logic	Go/no-go G1: Extension bundle yields REPRODUCED 3/3 headless on buggy; golden table rows 1–3 pass
M5 Prune, export, CLI, verify	ddmin, spec exporter with self-check, all CLI commands, exit codes	Exported spec fails on buggy, passes on fixed; steps cut at least 50%; VERIFIED_FIXED and LOCATOR_DRIFT verified
M6 Server & dashboard	Endpoints, queue, SSRF guard, SQLite/Drizzle DB, dashboard pages, Dockerfile	Upload → baseline → verify → spec download works end-to-end in local Docker; security tests pass
M7 Benchmark & iterate	Run pnpm bench on real-world suite; fix top failure causes; re-run	Generated bench-results.json and Markdown summary table committed
M8 Ship	Deploy server and demo-shop, package extension zip, README, clean-room audit	Fresh clone works in under 3 minutes; CI and all release criteria green
Scope reduction order (if needed): Gemini summary → real-world open-source bug suite → Verify-Live → dashboard polish. Never cut Tier 1 (Record → Scrub → Reproduce → Prune → Export → Verify-Stubbed). Do not advance past M4 until G1 is green.

15. Risks & Mitigations
Risk	Mitigation
MV3 service worker evicted mid-recording	Long-lived port keep-alive, 30 s alarm tick, chunked IndexedDB persistence
Stub misses (volatile params, body variance)	Shared normalizers, method + path fallback tier, unmatchedRequests low-confidence warning
App breaks under fake clock	Support --no-clock flag recorded in result; default on only while golden suite passes
Frontend assets drift between capture and replay	Documented limitation; use pinned self-hosted builds in benchmarks; tag as asset-drift
Scrubber false negatives	Popup preview listing redactions + option to redact more; server audit rejects high-confidence leaks
SSR or cookie-gated pages	Document snapshot hint, AUTH_REQUIRED detection, optional storageState
Chromium RAM limits on small hosts	Concurrency 1, 700 MB free-memory guard, 2 GB host RAM recommended
Anti-bot or login-heavy sites	Benchmark only test-friendly or self-hosted apps
Flaky green verdicts	3-run rule, mandatory baseline, 2 s observation window, never emit green without evidence
16. Agent Rules (Copy into CLAUDE.md / AGENTS.md)
Markdown
# ReproBox: Agent Rules

Project: Chrome MV3 extension records a web bug into a scrubbed `.repro` bundle; Playwright
replays it deterministically with stubbed network; a pruner shrinks it; an exporter emits
`repro.spec.ts`; Verify-Fix checks a patched URL. Full spec: `docs/SPEC.md` (source of truth).

Commands: `pnpm dev | build | test | e2e | lint | typecheck | demo | bench`

## Rules
1. Read the relevant section of `docs/SPEC.md` before starting each milestone.
2. Write tests first for scrubber, normalizers, classifier, and SSRF guard. Keep them green.
3. Never fake an outcome. No hardcoded verdicts, no skipped or weakened tests to go green.
   If something fails, fix it or record it in `PROGRESS.md`.
4. Never invent benchmark numbers. Use only numbers produced by `pnpm bench`.
5. Never log or commit secrets. `.env` is git-ignored; keep `.env.example` current.
6. Unit tests make no network calls. E2E runs only against the local `demo-shop`.
7. TypeScript `strict`. No `any` without a justifying comment. Small functions. Pin exact dependency versions.
8. Verify library APIs against the installed version's types or docs. Do not guess.
9. Schema changes must update `migrate()`, golden fixtures, and docs in the same commit.
10. SSRF guard stays enabled in production config. `ALLOW_PRIVATE_TARGETS` defaults to `false`.
11. After each milestone: run its gate, commit (conventional commits), tag `mN`,
    and update `PROGRESS.md` (done, next, blockers, decisions).
12. If blocked more than 20 minutes on one problem, log it in `PROGRESS.md` and apply the
    scope reduction order in `docs/SPEC.md` Part 14 instead of rabbit-holing.
13. Ask the human only for the human-only steps in `docs/SPEC.md` Part 1.
14. End each milestone report with: what was built, the exact gate output, and what is not done.

Definition of done for any feature: code + tests + a line in `README.md` or `docs/SPEC.md` if
behavior changed + gate output pasted in `PROGRESS.md`.
