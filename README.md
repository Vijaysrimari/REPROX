# ReproBox (REPROX)

**A non-technical user records a web bug on any site; ReproBox scrubs secrets locally, replays the session deterministically in isolated headless Chromium, shrinks noisy steps to a minimal Playwright test, and verifies fixes with an honest verdict.**

Core loop: `Record → Scrub → Bundle → Reproduce (stubbed) → Prune → Export repro.spec.ts → Verify-Fix → Verdict`

---

## Table of Contents

- [3-Command Quickstart](#3-command-quickstart)
- [Repository Layout](#repository-layout)
- [Architecture](#architecture)
- [How It Works](#how-it-works)
- [Chrome Extension & Popup Workflow](#chrome-extension--popup-workflow)
- [Web Dashboard & DevTools](#web-dashboard--devtools)
- [Five Demo-Shop Scenarios](#five-demo-shop-scenarios)
- [Scope & Limitations](#scope--limitations)
- [Security Model](#security-model)
- [Benchmark Results](#benchmark-results)
- [CLI Reference](#cli-reference)
- [CI Checks (GitHub Actions)](#ci-checks-github-actions)
- [Deployment (Docker, AWS EC2 & Render)](#deployment-docker-aws-ec2--render)
- [Workspace Scripts & Environment Variables](#workspace-scripts--environment-variables)

---

## 3-Command Quickstart

Prerequisites: **Node 22 LTS**, **pnpm 9+** (tested with `10.28.0`), and **Chromium** (installed via Playwright).

```bash
pnpm install && pnpm build && pnpm exec playwright install chromium
pnpm demo
```

In a second terminal (while `pnpm demo` serves `buggy` on `4000`, `fixed` on `4001`, and `drifted` on `4002`):

```bash
node apps/cli/dist/index.js run fixtures/golden/checkout.repro
node apps/cli/dist/index.js verify fixtures/golden/checkout.repro --url http://127.0.0.1:4001
```

To launch the local server and web dashboard (`http://127.0.0.1:8787`):

```bash
HOST=127.0.0.1 ALLOW_PRIVATE_TARGETS=true DATA_DIR=./data pnpm --filter @reprobox/server start
```

On the landing page, you can:
- Click **Play demo** to step through the checkout recording without uploading anything.
- Click **Download sample** and **Upload bundle** to run a `.repro` bundle against the local demo shop.
- Click **Download extension** to download a `reprobox-extension.zip` pre-configured for that server's origin.

---

## Repository Layout

```text
reprobox/
  packages/shared/       # Zod v1.0.0 schemas, local HMAC scrubber, normalizers, triage, status, migrate()
  packages/replay/       # Playwright replay engine, FIFO stubber, locator ladder, oracle, ddmin pruner, spec exporter
  apps/extension/        # Chrome MV3 extension (MAIN-world hooks, content recorder, closed overlay, popup, DevTools, options)
  apps/server/           # Fastify 5 API, SQLite + Drizzle ORM, p-queue Chromium runner, SSRF guard, Gemini summary
  apps/web/              # React 18 + Vite + Tailwind dashboard (timeline, network, console, before/after diff, spec viewer)
  apps/cli/              # Commander CLI (run, verify, prune, export, inspect, upload) with CI exit codes
  apps/demo-shop/        # Controlled test shop serving buggy (:4000), fixed (:4001), and drifted (:4002)
  e2e/                   # Full-loop Playwright E2E suite (demo, extension, replay, CLI, dashboard, Bug Lab)
  fixtures/              # Golden .repro bundles + 40+ secret leak fixtures
  benchmarks/            # Real-world + self-hosted benchmark runner and published results
  .github/workflows/     # 8-check GitHub Actions CI pipeline (ci.yml)
  Dockerfile             # Playwright v1.66.0-noble container running non-root pwuser
  docker-compose.yml     # Local/production container definition with /data volume and ipc: host
  render.yaml            # Render Blueprint for reprobox-server + reprobox-demo-shop
```

---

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
   - The MV3 extension pairs a `MAIN`-world `fetch`/`XHR`/error/navigation hook with an isolated content-script action recorder and a closed-shadow-root overlay (`● REC`, step counter, **Stop**, **Mark as wrong**, **Cancel**).
   - Events pass through a format-preserving local HMAC scrubber (`createScrubber`) before touching IndexedDB, replacing headers (`authorization`, `cookie`, `x-api-key`, `x-csrf-token`), JWTs, provider keys (`AKIA...`, `sk-...`, `ghp_...`, `AIza...`), Luhn-valid cards, emails, phone numbers, Aadhaar/PAN, sensitive inputs, and storage snapshots. The `bundleSalt` stays strictly in memory and is discarded on export.
2. **Deterministic Replay (`packages/replay`)**:
   - Runs 3 parallel isolated `BrowserContext`s with recorded viewport/DPR/locale/timezone, seeded `Math.random` & `crypto.randomUUID`, `page.clock.install({ time: clockSeed })`, reduced motion, and CSS animation suppression.
   - Routes `fetch`/`XHR` to keyed FIFO sequences (`stubKey(method, url, body)`) with volatile query stripping, sorted JSON keys, UUID/timestamp normalization, GraphQL `operationName` keying, method+path fallback, and recorded latency preservation (`min(latencyMs, 1500)`).
   - Serves `htmlSnapshot` when `ssrHint` is set in `reproduce` mode; in `verify-stubbed` mode, loads the patched target's live HTML so frontend/SSR fixes are tested honestly.
   - Resolves targets using a 7-tier locator ladder (`testid` → `role` → `label` → `placeholder` → stable `id` → `text` → `css` with fingerprint check).
3. **Prune & Export (`packages/replay`)**:
   - Static filtering merges consecutive fills and truncates after `failurePointActionId`; navigation-suffix checks and parallel Zeller delta debugging (`ddmin`) shrink steps within a 20-replay / 90 s budget and trim unconsumed stubs.
   - Exports a standalone `repro.spec.ts`, `fixtures/stubs.json`, `playwright.config.ts`, pinned `package.json`, and `README.md`, with an automated self-check writing `export-manifest.json`.
4. **Verify-Fix & Verdict (`classify.ts`)**:
   - Requires a prior `REPRODUCED` baseline (`3/3` hits) before allowing verification. Never reports green unless `VERIFIED_FIXED` (failure point reached `3/3` times, `2 s` post-failure observation window clean, page not blank).
   - Possible verdicts: `REPRODUCED`, `FLAKY`, `NOT_REPRODUCED`, `VERIFIED_FIXED`, `PARTIAL_FIX`, `LOCATOR_DRIFT`, `AUTH_REQUIRED`, `UNSUPPORTED_FRAME`, `INFRA_ERROR`.

---

## Chrome Extension & Popup Workflow

### Build & Package

```bash
pnpm package:extension
```

This builds `apps/extension/dist` (including `REPROX` icons `16x16`, `48x48`, `128x128` in `icons/` and `defaults.json`) and packages `apps/extension/reprobox-extension.zip`.

- Set `REPROBOX_DEFAULT_SERVER` before `pnpm package:extension` to bake a custom server URL into `defaults.json` (defaults to `http://localhost:8787`; when downloaded from a running server via `GET /api/extension.zip`, the server rewrites `defaults.json` dynamically to its `PUBLIC_URL`).
- **Load unpacked in Chrome / Chromium / Ardia**:
  1. Open `chrome://extensions` and enable **Developer mode**.
  2. Click **Load unpacked** and select `apps/extension/dist` (or an extracted `reprobox-extension.zip` folder).
  3. Optionally override the upload server URL in **Extension options**.

### Recording & Server Actions Inside the Popup

1. Click **Reload and record** to capture initial requests, storage, errors, and user actions.
2. During recording, drag the six-dot handle on the floating toolbar (or focus it and press `Enter`) to move between top and bottom edges. Use **Mark as wrong** (or press `Escape` to cancel) to record a `domAssertion` for silent visual bugs.
3. Click **Stop** to view steps, request count, errors, and **N secrets redacted locally**.
4. Click **Download .repro** or **Upload**:
   - After **Upload**, the popup persists the receipt and polls `/api/runs/:id` live until **Baseline** finishes (`Reproduced (3/3)`).
   - From the popup you can run **Prune steps**, **Verify Fix** (against a target URL in **Stubbed** or **Live** mode), download **`repro.spec.ts (.zip)`**, copy the read-only share URL, save your private management token, or click **Open full dashboard** (which securely passes the management token via URL `#token=` hash into `localStorage` and immediately strips the hash).

---

## Web Dashboard & DevTools

- **Landing page (`/`)**: Drag-and-drop `.repro` uploader, **Download extension** (`/api/extension.zip` + Chrome **Load unpacked** guide), interactive **Play demo** walkthrough, recent uploads list (`localStorage`), and FAQ.
- **Bundle detail (`/b/:id`) & Read-only share (`/s/:token`)**: Synchronized step timeline + screenshots, network stub inspector, normalized console failure signature, `repro.spec.ts` preview/zip download, **Prune**, **Verify Fix**, and optional **Explain with AI** (`GEMINI_API_KEY`).
- **Run detail (`/r/:id`)**: Live SSE progress, per-run verdict breakdown, **Before/After** split slider with `pixelmatch` visual diff overlay, and downloadable `trace.zip`, `.jpg` screenshots, and `.webm` video.
- **Local dashboard shortcut**: Run `pnpm dashboard` after building to start a local dashboard bound to `127.0.0.1` (default port `8790`, reads root `.env`).
- **Chrome DevTools (`ReproBox` panel)**: Inspect the last recording from the tab, open a saved `.repro` file, review failed requests, and run local developer reports or optional Gemini analysis with a temporary key. See [docs/DEVTOOLS.md](docs/DEVTOOLS.md).

---

## Five Demo-Shop Scenarios

Run `pnpm demo` and visit [Shop scenarios](http://127.0.0.1:4000/scenarios). Start on port `4000` (`buggy`), click **Reload and record**, perform the action (using **Mark as wrong** for silent DOM bugs), stop, and verify against `http://127.0.0.1:4001` (`fixed`) or `http://127.0.0.1:4002` (`drifted`, which renames/removes selectors to trigger `LOCATOR_DRIFT`).

| Workflow | Action | Buggy (`:4000`) | Fixed (`:4001`) |
| --- | --- | --- | --- |
| Checkout | Apply `EXPIRED` | Missing `discountCents` crashes checkout | Checkout stays open and displays "Coupon expired" |
| Cart | Change notebook quantity to `2` | Mark the `$NaN` total | `$36.00` |
| Search | Enter `Field  notebook` (two spaces) | Mark `0 products` | `1 product` |
| Shipping | Estimate delivery to ZIP `02139` | Mark the `$8.00` quote | `$4.50` |
| Orders | Choose **Newest first** in a fresh tab | Mark the first order heading (`#102`) | `#103` comes first |

---

## Scope & Limitations

- **Frontend-observable failures**: Stubbing a recorded `500` proves the frontend handles the error cleanly, not that a backend bug is fixed. Use `--live` (`verify-live`) against a staging backend to verify backend fixes.
- **Supported**: Open shadow DOM (`shadowPath`), same-origin iframes (best effort), `fetch` and `XMLHttpRequest`, and GraphQL over `POST`.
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
- **SSRF guard (`apps/server/src/ssrf.ts`)**: `ALLOW_PRIVATE_TARGETS` defaults to `false`. Only `http:`/`https:` URLs without embedded credentials are permitted. DNS `A`/`AAAA` lookups block loopback, RFC1918 private ranges, link-local, CGNAT, IPv6 ULA/link-local, IPv4-mapped IPv6, and cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`) before hosted HTTP requests. Hosted runs block WebSockets and stop on HTTP redirects; use the final target URL. Local CLI runs retain normal browser redirect handling. Pair with platform egress firewall rules blocking RFC1918/metadata CIDR ranges for defense in depth.
- **Browser & parser isolation**: Docker runs as non-root `pwuser` with Chromium sandbox enabled (`--ipc=host` recommended; set `PLAYWRIGHT_NO_SANDBOX=true` only if host seccomp restricts namespaces). JSON uploads enforce a 25 MB size cap and max nesting depth of 64 before parsing.
- **Access, limits & retention**: Unguessable bundle IDs, 128-bit `shareToken`, single-display `deleteToken` (stored as SHA-256 hashes), rate limits (30 uploads/hr, 20 runs/hr per IP), 700 MB free-memory guard, and automatic hourly TTL cleanup (`TTL_DAYS=14`). Run, prune, summary, and delete operations require the management token in `x-delete-token`.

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

## CLI Reference

Run via `node apps/cli/dist/index.js <command>` (or `pnpm --filter @reprobox/cli exec reprobox <command>`):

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

## CI Checks (GitHub Actions)

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs **8 automated checks** on every push and pull request:

1. **Format Check (Prettier)** (`pnpm format`)
2. **Lint (ESLint)** (`pnpm lint`)
3. **Typecheck (TypeScript Strict)** (`pnpm typecheck`)
4. **Unit & Property Tests (Vitest)** (`pnpm test`)
5. **Security & Vulnerability Audit** (ensures `.env` is untracked, scans source files for leaked token prefixes, runs `pnpm audit --prod --audit-level=critical`)
6. **Build & Package Extension** (`pnpm build` + `pnpm package:extension` + zip check)
7. **Docker Build & Health Smoke Test** (builds `Dockerfile`, boots container with `ALLOW_PRIVATE_TARGETS=false`, verifies `/healthz` and `/api/extension.zip`)
8. **E2E Suite (Playwright)** (installs Chromium, verifies sandboxed launch, runs `pnpm e2e`, uploads failure traces)

---

## Deployment (Docker, AWS EC2 & Render)

### Local Docker

```bash
docker compose up --build
```

### AWS EC2 (Manual Docker + Caddy HTTPS)

1. Launch an Ubuntu 24.04 LTS EC2 instance (`t3.medium` 4 GB RAM recommended, `t3.small` 2 GB minimum, `30 GiB gp3` EBS, ports `22`/`80`/`443` open, attached Elastic IP).
2. Install Docker, Docker Compose v2, Git, and Caddy (`sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git caddy`).
3. Clone the repo (`~/reprox`), create `.env` (`PUBLIC_URL=https://<your-domain-or-ip>.sslip.io` and optional `GEMINI_API_KEY`), configure a `compose.prod.yml` override keeping `/data` persistent and `ALLOW_PRIVATE_TARGETS=false`, and run:
   ```bash
   sudo docker compose -f docker-compose.yml -f compose.prod.yml up -d --build
   ```
4. Configure Caddy to reverse-proxy `https://<your-domain>` → `127.0.0.1:8787` (and optional `demo-shop` subdomains → `127.0.0.1:4000..4002`), then verify `/healthz`.

### Render

Connect the repo as a Blueprint using [`render.yaml`](render.yaml) (provisions `reprobox-server` with a 2 GB `/data` disk and `reprobox-demo-shop`), then set `PUBLIC_URL` on `reprobox-server` to your assigned `https://<service>.onrender.com` URL.

---

## Workspace Scripts & Environment Variables

### Scripts

```bash
pnpm dev                # Start workspace dev watchers
pnpm build              # Build all workspace packages and apps
pnpm format             # Check Prettier formatting across TS/TSX/E2E files
pnpm lint               # Run ESLint across the repo
pnpm typecheck          # Run strict TypeScript check (tsc --noEmit)
pnpm test               # Run Vitest unit & security tests
pnpm e2e                # Run full Playwright E2E suite
pnpm demo               # Serve demo-shop variants on ports 4000, 4001, 4002
pnpm dashboard          # Run local 127.0.0.1 dashboard reading root .env
pnpm bench              # Run real-world & self-hosted benchmark suite
pnpm package:extension  # Build and zip Chrome extension to apps/extension/reprobox-extension.zip
```

### Environment Variables (`.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP server port |
| `DATA_DIR` | `/data` (Docker) / `./data` (local) | Persistent storage for SQLite DB, bundles, and run artifacts |
| `PUBLIC_URL` | `http://localhost:8787` | Base URL for dashboard links, share links, and `/api/extension.zip` |
| `TTL_DAYS` | `14` | Bundle and artifact retention in days |
| `MAX_CONCURRENCY` | `1` | Parallel browser replay jobs (`1` or `2`) |
| `ALLOW_PRIVATE_TARGETS` | `false` | Must remain `false` in production; enable only for trusted local testing |
| `GEMINI_API_KEY` | unset | Optional Gemini API key enabling "Explain with AI" |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID used when `GEMINI_API_KEY` is set |
