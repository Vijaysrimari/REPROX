# ReproBox

**A non-technical user records a web bug on any site; ReproBox replays it deterministically, shrinks it to a minimal Playwright test, and verifies fixes with an honest verdict.**

Core loop: `Record → Scrub → Bundle → Reproduce (stubbed) → Prune → Export repro.spec.ts → Verify-Fix → Verdict`

---

## 3-Command Quickstart

Prerequisites: **Node 22 LTS**, **pnpm 9+**, and **Chromium** (installed via Playwright).

```bash
pnpm install && pnpm build && pnpm exec playwright install chromium
pnpm demo
```

In a second terminal (while `pnpm demo` serves `buggy` on `4000`, `fixed` on `4001`, and `drifted` on `4002`):

```bash
node apps/cli/dist/index.js run fixtures/golden/checkout.repro
node apps/cli/dist/index.js verify fixtures/golden/checkout.repro --url http://127.0.0.1:4001
```

To launch the local server and web dashboard (`http://localhost:8787`):

```bash
HOST=127.0.0.1 ALLOW_PRIVATE_TARGETS=true DATA_DIR=./data pnpm --filter @reprobox/server start
```

On the dashboard, choose **Play demo** to inspect the checkout recording without uploading anything. The timeline uses screenshots captured from the local demo shop. Network and Console show data from the golden recording. Choose **Download sample** and then **Upload bundle** to run it against the local demo shop. The browser remembers your recent uploads, management tokens and color theme in local storage.

## Developer reports and DevTools

Open an uploaded bundle to inspect the failing step, replay results and suggested checks. Copy or download the report for an issue. For a local dashboard that reads the root `.env`, run `pnpm dashboard` after building. It binds to 127.0.0.1 and defaults to port 8790 unless `PORT` is set. The dashboard uses its own optional `GEMINI_API_KEY`.

In Chrome DevTools, choose **ReproBox** to inspect the last recording from this tab, open a saved file or review failed network requests. Local reports work without Gemini. For AI, preview the evidence and provide your own temporary API key. See the [test guide and extension deployment plan](docs/DEVTOOLS.md).

---

Below recent bundles, **How it works** walks through recording, replay and verification. The dashboard footer links to the recording guide, common questions and replay tools.

The sample replay highlights each step and shows its remaining time during playback. The dashboard follows your system’s reduced-motion setting, and playback starts only when you press Play.

The Chrome popup remembers its own theme and shows elapsed time when reopened during a recording. The preview counts steps, recorded requests, errors (failed HTTP requests plus the first error signature) and redactions. Save the private management token before closing the upload receipt. **Copy link** copies the read-only share URL.

In extension settings, **Upload server** and **Save** become available once the saved address or packaged default has loaded. Saving a new address overrides the default for future uploads.

During recording, drag the six-dot handle to move the toolbar, or focus it and press Enter to switch between the top and bottom edges. Choose **Mark as wrong** and click the incorrect element, or press Escape to exit selection. The toolbar follows the popup theme and respects reduced motion.

Run `pnpm bench --local` to measure the four self-hosted scenarios. The command prints the results and preserves the full published benchmark report.

## Five shop scenarios

Run `pnpm demo` and visit [Shop scenarios](http://127.0.0.1:4000/scenarios). Each workflow links to both builds. Start on port 4000, choose **Reload and record**, then perform the action below. For a silent error, use **Mark as wrong** on the specified result. Stop, download the recording, and verify against `http://127.0.0.1:4001`.

| Workflow | Action | Original build | Patched build |
| --- | --- | --- | --- |
| Checkout | Apply `EXPIRED` | The missing discount crashes checkout | Checkout stays open and displays “Coupon expired” |
| Cart | Change notebook quantity to 2 | Mark the $NaN total | $36.00 |
| Search | Enter Field and notebook separated by two spaces | Mark “0 products” | One matching notebook |
| Shipping | Estimate delivery to ZIP `02139` | Mark the $8.00 quote | $4.50 |
| Orders | Choose **Newest first** in a fresh tab | Mark the first order heading (#102) | #103 comes first |

The shop uses a seeded catalog, coupon expiry dates and order history. Try `SAVE2` for a valid discount. Demo orders stay in the current tab’s session storage, and no payment is processed. Use a fresh tab for the seeded order comparison. The separate Bug Lab fixtures remain available to the extension tests.

## Architecture

```mermaid
flowchart LR
  Ext["Chrome MV3 Extension\n(MAIN + Content + Closed Overlay)"] -->|"Local HMAC Scrub\n(salt stays in RAM)"| Bundle[".repro Bundle\n(Zod v1.0.0)"]
  Bundle -->|"Upload + Detect Audit"| Server["Fastify 5 Server\n(SQLite + p-queue + SSRF Guard)"]
  Bundle --> CLI["CLI (reprobox)"]
  Server --> Engine["Playwright Replay Engine\n(Mulberry32 + Clock + FIFO Stubs)"]
  CLI --> Engine
  Engine --> Pruner["Delta-Debugging Pruner\n(ddmin, 20-replay budget)"]
  Pruner --> Exporter["Spec Exporter\n(repro.spec.ts + self-check)"]
  Engine --> Verifier["Verify-Fix + Classifier\n(Before/After Pixelmatch Diff)"]
  Server --> Web["React 18 Dashboard\n(Timeline, Network, Console, Spec)"]
```

---

## How It Works

1. **Record & Scrub (`apps/extension`, `packages/shared`)**:
   - The MV3 extension pairs a `MAIN`-world fetch/XHR/error/navigation hook with an isolated content-script action recorder and a closed-shadow-root overlay (`● REC`, step counter, Stop, Mark as wrong, Cancel).
   - Events pass through a format-preserving local HMAC scrubber (`createScrubber`) before touching IndexedDB, replacing headers (`authorization`, `cookie`, `x-api-key`, `x-csrf-token`), JWTs, provider keys (`AKIA...`, `sk-...`, `ghp_...`, `AIza...`), Luhn-valid cards, emails, phone numbers, Aadhaar/PAN, sensitive inputs, and storage snapshots. The `bundleSalt` stays strictly in memory and is discarded on export.
2. **Deterministic Replay (`packages/replay`)**:
   - Runs 3 parallel isolated BrowserContexts with recorded viewport/DPR/locale/timezone, seeded `Math.random` & `crypto.randomUUID`, `page.clock.install({ time: clockSeed })`, reduced motion, and CSS animation suppression.
   - Routes `fetch`/`XHR` to keyed FIFO sequences (`stubKey(method, url, body)`) with volatile query stripping, sorted JSON keys, UUID/timestamp normalization, GraphQL `operationName` keying, method+path fallback, and recorded latency preservation (`min(latencyMs, 1500)`).
   - Serves `htmlSnapshot` when `ssrHint` is set in `reproduce` mode; in `verify-stubbed` mode, loads the patched target's live HTML so frontend/SSR fixes are tested honestly.
   - Resolves targets using a 7-tier locator ladder (`testid` → `role` → `label` → `placeholder` → stable `id` → `text` → `css` with fingerprint check).
3. **Prune & Export (`packages/replay`)**:
   - Static filtering merges consecutive fills and truncates after `failurePointActionId`; navigation-suffix checks and parallel Zeller delta debugging (`ddmin`) shrink steps within a 20-replay / 90 s budget and trim unconsumed stubs.
   - Exports a standalone `repro.spec.ts`, `fixtures/stubs.json`, `playwright.config.ts`, pinned `package.json`, and `README.md`, with an automated self-check writing `export-manifest.json`.
4. **Verify-Fix & Verdict (`classify.ts`)**:
   - Requires a prior `REPRODUCED` baseline (3/3 hits) before allowing verification. Never reports green unless `VERIFIED_FIXED` (failure point reached 3/3 times, 2 s post-failure observation window clean, page not blank).

---

## Scope & Limitations

- **Frontend-observable failures**: Stubbing a recorded `500` proves the frontend handles the error cleanly, not that a backend bug is fixed. Use `--live` (`verify-live`) against a staging backend to verify backend fixes.
- **Supported**: Open shadow DOM, same-origin iframes (best effort), `fetch` and `XMLHttpRequest`, and GraphQL over `POST`.
- **Unsupported in v1 (detected & labeled, never silently failed)**:
  - Closed shadow roots and cross-origin iframes (`UNSUPPORTED_FRAME`)
  - `WebSocket`, `EventSource` (SSE), and `navigator.sendBeacon` (logged under `unreplayable`)
  - Canvas/WebGL interactions and file uploads
  - Pages behind a login wall without a supplied `--storage-state` (`AUTH_REQUIRED`)
- **Static asset drift**: JS/CSS/images load live during `reproduce` mode; frontend deployments between capture and replay can cause `asset-drift`.

---

## Security Model

- **Local scrubbing & server audit**: Secrets are tokenized locally before IndexedDB write. On upload (`POST /api/bundles`), the server runs a detect-only `audit()` and rejects bundles containing surviving unmarked JWTs, Luhn-valid cards, or provider keys (`HTTP 422`).
- **Extension permissions rationale**: `<all_urls>` allows capturing bugs on any site a reporter visits; hooks remain dormant unless the user explicitly starts recording on a tab. No screenshots, video, or `chrome.debugger` are used inside the extension.
- **SSRF guard (`apps/server/src/ssrf.ts`)**: `ALLOW_PRIVATE_TARGETS` defaults to `false`. Only `http:`/`https:` URLs without embedded credentials are permitted. DNS `A`/`AAAA` lookups block loopback, RFC1918 private ranges, link-local, CGNAT, IPv6 ULA/link-local, IPv4-mapped IPv6, and cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`) before hosted HTTP requests. Hosted runs block WebSockets and stop on HTTP redirects; use the final target URL. Local CLI runs retain normal browser redirect handling. For defense in depth against DNS rebinding, pair with platform egress firewall rules blocking RFC1918/metadata CIDR ranges.
- **Browser & parser isolation**: Docker runs as non-root `pwuser` with Chromium sandbox enabled (`--ipc=host` recommended; set `PLAYWRIGHT_NO_SANDBOX=true` only if host seccomp restricts namespaces). JSON uploads enforce a 25 MB size cap and max nesting depth of 64 before parsing.
- **Access, limits & retention**: Unguessable bundle IDs, 128-bit `shareToken`, single-display `deleteToken` (stored as SHA-256 hashes), rate limits (30 uploads/hr, 20 runs/hr per IP), 700 MB free-memory guard, and automatic hourly TTL cleanup (`TTL_DAYS=14`). The home page lists only bundle IDs already known to the browser. Run, prune, summary, and delete operations require the upload management token in the `x-delete-token` header. Share links grant read access. Request logs use route templates to keep tokens out of logs.

---

## Benchmark Results

Measured by `pnpm bench` (`benchmarks/bench-results.json`, `benchmarks/BENCHMARKS.md`):

Sample size: **7 scenarios** (`7/7` baseline `REPRODUCED` 3/3; `3/3` pre-fix/post-fix pairs `VERIFIED_FIXED` with `VERIFIED` standalone specs; `1/1` drifted build flagged `LOCATOR_DRIFT`):

| Scenario | Type | Steps (Orig → Pruned) | Redacted | Baseline | Verify | Spec Check | Failure Cause | Duration |
| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |
| Demo Shop: Checkout 500 Crash | self-hosted | 8 → 2 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 42.8s |
| Demo Shop: Silent $NaN Bug | self-hosted | 5 → 2 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 30.5s |
| Demo Shop: Drifted Locator | self-hosted | 8 → - | 1 | REPRODUCED (3/3) | LOCATOR_DRIFT | N/A | none | 12.5s |
| Conduit Mini: Shadow DOM + XHR + SSR | self-hosted | 2 → 1 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 18.2s |
| Playwright TodoMVC (public) | public-live | 4 → 2 | 0 | REPRODUCED (3/3) | N/A | N/A | none | 11.8s |
| SauceDemo Login Error (public) | public-live | 3 → 3 | 2 | REPRODUCED (3/3) | N/A | N/A | none | 11.0s |
| Practice Software Testing (public) | public-live | 3 → 1 | 36 | REPRODUCED (3/3) | N/A | N/A | none | 21.8s |

---

## Chrome Extension Install

Build and package the extension zip:

```bash
pnpm package:extension
```

This builds `apps/extension/dist` and produces `apps/extension/reprobox-extension.zip`.

**Load unpacked in Chrome**:
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `apps/extension/dist` (or extract `reprobox-extension.zip`).
3. Open **Extension options** to configure your server URL (defaults to `http://localhost:8787`).

---

## CLI Reference

Run via `node apps/cli/dist/index.js <command>` (or `pnpm --filter @reprobox/cli exec reprobox <command>`, or `npx github:<user>/reprobox` once published):

```bash
reprobox run <file.repro> [--headed] [--runs 3] [--out dir] [--no-clock] [--json]
reprobox verify <file.repro> --url <patched> [--live] [--storage-state file] [--stub-prefix <prefix>] [--out dir] [--no-clock] [--json]
reprobox prune <file.repro> [-o pruned.repro] [--json]
reprobox export <file.repro> [--out dir] [--check-against <url>] [--no-self-check] [--json]
reprobox inspect <file.repro> [--json]
reprobox upload <file.repro> --server <url> [--json]
```

**CI exit codes**:
- `0`: Expected verdict (`run` → `REPRODUCED`, `verify` → `VERIFIED_FIXED`, clean `inspect`/`export`/`upload`)
- `1`: Unexpected verdict (`NOT_REPRODUCED`, `FLAKY`, `PARTIAL_FIX`, `UNVERIFIED` export, missing baseline, audit leak)
- `2`: `LOCATOR_DRIFT`, `AUTH_REQUIRED`, `UNSUPPORTED_FRAME`
- `3`: `INFRA_ERROR` (or upload network failure)
- `4`: Invalid `.repro` bundle

---

## Deployment & Development

### AWS EC2

The [EC2 workflow](.github/workflows/deploy.yml) runs after CI succeeds on `main` or on manual dispatch. When deployment credentials are configured, it updates the checkout in `~/reprox` and starts the server with `docker-compose.yml` and the host's `compose.prod.yml` override.

Set the server's `PUBLIC_URL` in the production override to the public HTTPS origin. ReproBox uses it for dashboard links, share links and the upload server in extension downloads. Keep `/data` persistent and `ALLOW_PRIVATE_TARGETS=false`. Check `/healthz` after deployment.

### Local Docker

```bash
docker compose up --build
```

Production environment variables (`.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP server port |
| `DATA_DIR` | `/data` (Docker) / `./data` (local) | Persistent storage for SQLite DB, bundles, and run artifacts |
| `PUBLIC_URL` | `http://localhost:8787` | Base URL for dashboard links, share links and extension downloads |
| `TTL_DAYS` | `14` | Bundle and artifact retention in days |
| `MAX_CONCURRENCY` | `1` | Parallel browser replay jobs (`1` or `2`) |
| `ALLOW_PRIVATE_TARGETS` | `false` | Must remain `false` in production; enable only for trusted local testing |
| `GEMINI_API_KEY` | unset | Optional Gemini API key enabling "Explain with AI" |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID used when `GEMINI_API_KEY` is set |

### Workspace Scripts

```bash
pnpm dev                # Start workspace dev watchers
pnpm build              # Build all workspace packages and apps
pnpm lint               # Run ESLint across the repo
pnpm typecheck          # Run strict TypeScript check (tsc --noEmit)
pnpm test               # Run Vitest unit & security tests
pnpm e2e                # Run full Playwright E2E suite (demo-shop, extension, replay, CLI, dashboard)
pnpm demo               # Serve demo-shop variants on ports 4000 (buggy), 4001 (fixed), 4002 (drifted)
pnpm bench              # Run real-world & self-hosted benchmark suite
pnpm package:extension  # Build and zip Chrome extension to apps/extension/reprobox-extension.zip
```
