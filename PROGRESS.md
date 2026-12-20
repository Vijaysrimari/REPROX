# ReproBox progress

## M0 scaffold

Staged the project in the supplied Windows workspace. The attached specification is preserved byte-for-byte in docs/SPEC.md. The workspace pins Playwright 1.66.0 and pnpm 10.28.0.

### Windows gate output

```text
> reprobox@ lint D:\PROJECTS\REPROX
> eslint .

> reprobox@ typecheck D:\PROJECTS\REPROX
> tsc --noEmit

> reprobox@ test D:\PROJECTS\REPROX
> vitest run

 RUN  v3.2.4 D:/PROJECTS/REPROX

 ✓ packages/shared/src/version.test.ts (1 test) 6ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  19:48:01
   Duration  1.86s (transform 266ms, setup 0ms, collect 261ms, tests 6ms, environment 0ms, prepare 628ms)
```

All three commands exited 0. Ubuntu installed as a WSL2 distribution, but launching /bin/true or /bin/uname fails with Wsl/Service/E_UNEXPECTED, including after terminating and relaunching the distribution. The Linux checkout and gate are pending. Resume by cloning this checkpoint to ~/projects/reprobox inside Ubuntu, installing dependencies from the lockfile, and rerunning the gate before tagging m0 and beginning M1. Later milestone script targets are reserved for their implementations.
## M0 accepted in Ubuntu 24.04.5 LTS

Created a separate WSL2 Ubuntu 24.04 checkout under /home/reprobox/projects/reprobox and installed Node 22.24.0 and pnpm 10.28.0. Frozen installation succeeded. Gate output follows.

```text
> reprobox@ lint /home/reprobox/projects/reprobox
> eslint .

> reprobox@ typecheck /home/reprobox/projects/reprobox
> tsc --noEmit

> reprobox@ test /home/reprobox/projects/reprobox
> vitest run

 RUN  v3.2.4 /home/reprobox/projects/reprobox

 ✓ packages/shared/src/version.test.ts (1 test) 4ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  14:24:17
   Duration  640ms (transform 78ms, setup 0ms, collect 66ms, tests 4ms, environment 0ms, prepare 145ms)
```

All three commands exited 0. Next milestone is M1.

## M1 shared package

Strict bundle schema, migration, status enum, request normalization, HMAC scrubber and upload audit implemented. Card strings are explicitly masked per user decision. Full export audit passed against the seeded fixtures. Next milestone is the demo shop.

```text

> reprobox@ lint /home/reprobox/projects/reprobox
> eslint .


> reprobox@ typecheck /home/reprobox/projects/reprobox
> tsc --noEmit


> reprobox@ test /home/reprobox/projects/reprobox
> vitest run


 RUN  v3.2.4 /home/reprobox/projects/reprobox

 ✓ packages/shared/src/version.test.ts (1 test) 3ms
 ✓ packages/shared/src/schema.test.ts (6 tests) 26ms
 ✓ packages/shared/src/normalize.test.ts (4 tests) 91ms
 ✓ packages/shared/src/scrub.test.ts (7 tests) 126ms

 Test Files  4 passed (4)
      Tests  18 passed (18)
   Start at  14:29:48
   Duration  1.24s (transform 440ms, setup 0ms, collect 972ms, tests 246ms, environment 2ms, prepare 860ms)

```

## M2 demo shop

Served buggy, fixed, and drifted locally. Browser tests drove both scenarios in each variant. On the first rerun a randomized replacement happened to contain the three-digit CVV fixture as a substring. Seeded the two full-text leak checks for reproducibility and kept the property tests randomized. Next is M3 recording.

```text
buggy http://127.0.0.1:4000
fixed http://127.0.0.1:4001
drifted http://127.0.0.1:4002

> reprobox@ lint /home/reprobox/projects/reprobox
> eslint .


> reprobox@ typecheck /home/reprobox/projects/reprobox
> tsc --noEmit


> reprobox@ test /home/reprobox/projects/reprobox
> vitest run


 RUN  v3.2.4 /home/reprobox/projects/reprobox

 ✓ packages/shared/src/version.test.ts (1 test) 4ms
 ✓ packages/shared/src/schema.test.ts (6 tests) 25ms
 ✓ packages/shared/src/normalize.test.ts (4 tests) 88ms
 ✓ packages/shared/src/scrub.test.ts (7 tests) 106ms

 Test Files  4 passed (4)
      Tests  18 passed (18)
   Start at  14:32:13
   Duration  987ms (transform 297ms, setup 0ms, collect 806ms, tests 222ms, environment 2ms, prepare 833ms)


> reprobox@ e2e /home/reprobox/projects/reprobox
> playwright test


Running 6 tests using 1 worker

  ✓  1 e2e/demo.spec.ts:4:3 › buggy coupon handling (782ms)
  ✓  2 e2e/demo.spec.ts:22:3 › buggy quantity handling (223ms)
  ✓  3 e2e/demo.spec.ts:4:3 › fixed coupon handling (455ms)
  ✓  4 e2e/demo.spec.ts:22:3 › fixed quantity handling (216ms)
  ✓  5 e2e/demo.spec.ts:4:3 › drifted coupon handling (453ms)
  ✓  6 e2e/demo.spec.ts:22:3 › drifted quantity handling (218ms)

  6 passed (3.6s)
```

## M3 extension

The user confirmed recording and download availability in stable Chrome. Persistent-context Chromium tests captured both scenarios and validated their exported bundles, initial requests and privacy audit. The service worker serializes IndexedDB operations. The bridge encrypts data and pairs isolated and MAIN controls at document start. Saved the recorded bundles under fixtures/golden. Next gate is M4 G1.

```text

> reprobox@ lint /home/reprobox/projects/reprobox
> eslint .


> reprobox@ typecheck /home/reprobox/projects/reprobox
> tsc --noEmit


> reprobox@ test /home/reprobox/projects/reprobox
> vitest run


 RUN  v3.2.4 /home/reprobox/projects/reprobox

 ✓ packages/shared/src/version.test.ts (1 test) 4ms
 ✓ packages/shared/src/schema.test.ts (6 tests) 36ms
 ✓ packages/shared/src/normalize.test.ts (4 tests) 88ms
 ✓ packages/shared/src/scrub.test.ts (7 tests) 111ms

 Test Files  4 passed (4)
      Tests  18 passed (18)
   Start at  14:44:46
   Duration  1.04s (transform 308ms, setup 0ms, collect 901ms, tests 238ms, environment 2ms, prepare 839ms)


> extension@0.1.0 build /home/reprobox/projects/reprobox/apps/extension
> vite build

vite v6.4.1 building for production...
transforming...
✓ 32 modules transformed.
rendering chunks...
computing gzip size...
dist/options.html                0.46 kB │ gzip:  0.29 kB
dist/popup.html                  0.63 kB │ gzip:  0.33 kB
dist/assets/style-CV8zr1vu.css   0.35 kB │ gzip:  0.25 kB
dist/options.js                  0.41 kB │ gzip:  0.28 kB
dist/assets/style-DegLHXym.js    0.71 kB │ gzip:  0.40 kB
dist/popup.js                    1.77 kB │ gzip:  0.94 kB
dist/background.js              65.66 kB │ gzip: 16.76 kB
✓ built in 694ms
vite v6.4.1 building for production...
transforming...
✓ 7 modules transformed.
rendering chunks...
computing gzip size...
dist/main-world.js  13.75 kB │ gzip: 5.65 kB
✓ built in 145ms
vite v6.4.1 building for production...
transforming...
✓ 37 modules transformed.
rendering chunks...
computing gzip size...
dist/content.js  93.99 kB │ gzip: 28.07 kB
✓ built in 589ms

> reprobox@ e2e /home/reprobox/projects/reprobox
> playwright test


Running 8 tests using 2 workers

  ✓  1 e2e/demo.spec.ts:4:3 › buggy coupon handling (1.2s)
  ✓  3 e2e/demo.spec.ts:22:3 › buggy quantity handling (314ms)
  ✓  2 e2e/extension.spec.ts:7:3 › extension exports checkout from a real tab (2.2s)
  ✓  4 e2e/demo.spec.ts:4:3 › fixed coupon handling (668ms)
  ✓  6 e2e/demo.spec.ts:22:3 › fixed quantity handling (538ms)
  ✓  7 e2e/demo.spec.ts:4:3 › drifted coupon handling (682ms)
  ✓  8 e2e/demo.spec.ts:22:3 › drifted quantity handling (309ms)
  ✓  5 e2e/extension.spec.ts:7:3 › extension exports quantity from a real tab (2.4s)

  8 passed (5.8s)
```


## M4 replay engine

Implemented `@reprobox/replay` with deterministic browser setup (seeded `Math.random`, `crypto.randomUUID`, `page.clock.install`, reduced motion, disabled CSS animations), FIFO stub sequencing with path fallback and timing preservation, 7-tier locator ladder with frame/shadow chaining and CSS fingerprint verification, failure oracle matching, verdict classification, and before/after screenshot diffs (`pixelmatch` + `pngjs`). Verified Go/no-go gate G1: extension-recorded golden bundles reproduce `3/3` headless on `buggy`, verify `VERIFIED_FIXED` on `fixed`, trigger `LOCATOR_DRIFT` on `drifted`, keep reproducing when `demo-shop` flips to `valid`, detect `AUTH_REQUIRED` on `?auth=required`, and refuse verification without a baseline. Next milestone is M5 (pruner, spec exporter, and CLI).

```text
> reprobox@ lint D:\PROJECTS\REPROX
> eslint .

> reprobox@ typecheck D:\PROJECTS\REPROX
> tsc --noEmit

> reprobox@ test D:\PROJECTS\REPROX
> vitest run

 ✓ packages/shared/src/version.test.ts (1 test) 7ms
 ✓ packages/replay/src/classify.test.ts (6 tests) 10ms
 ✓ packages/replay/src/locators.test.ts (3 tests) 100ms
 ✓ packages/shared/src/schema.test.ts (6 tests) 62ms
 ✓ packages/replay/src/oracle.test.ts (2 tests) 14ms
 ✓ packages/replay/src/stubs.test.ts (2 tests) 20ms
 ✓ packages/shared/src/normalize.test.ts (4 tests) 76ms
 ✓ packages/shared/src/scrub.test.ts (7 tests) 147ms

 Test Files  8 passed (8)
      Tests  31 passed (31)

> reprobox@ e2e D:\PROJECTS\REPROX
> playwright test

Running 14 tests using 3 workers
  ok  1 e2e\demo.spec.ts:4:3 › buggy coupon handling (1.0s)
  ok  4 e2e\demo.spec.ts:22:3 › buggy quantity handling (532ms)
  ok  5 e2e\demo.spec.ts:4:3 › fixed coupon handling (694ms)
  ok  6 e2e\demo.spec.ts:22:3 › fixed quantity handling (362ms)
  ok  7 e2e\demo.spec.ts:4:3 › drifted coupon handling (595ms)
  ok  8 e2e\demo.spec.ts:22:3 › drifted quantity handling (329ms)
  ok  2 e2e\extension.spec.ts:7:3 › extension exports checkout from a real tab (4.1s)
  ok  9 e2e\extension.spec.ts:7:3 › extension exports quantity from a real tab (3.2s)
  ok  3 e2e\replay.spec.ts:9:3 › checkout baseline and fix verdicts (14.5s)
  ok 10 e2e\replay.spec.ts:9:3 › quantity baseline and fix verdicts (7.7s)
  ok 11 e2e\replay.spec.ts:67:1 › stubs reproduce expired coupon even when live server flips to valid (2.6s)
  ok 12 e2e\replay.spec.ts:89:1 › detects auth-walled targets as AUTH_REQUIRED (552ms)
  ok 13 e2e\replay.spec.ts:99:1 › resolves all locator tiers against fixture HTML in Chromium (196ms)
  ok 14 e2e\replay.spec.ts:139:1 › verification refuses a missing baseline (6ms)

  14 passed (29.8s)
```

## M5 pruner, spec exporter, and CLI

Implemented delta-debugging pruner (`packages/replay/src/prune.ts`) with static fill merging, failure-point truncation, navigation-suffix and Zeller ddmin reduction (2 parallel contexts, 20-replay / 90s budget, 3/3 confirmation with Stage 2 fallback, and stub trimming from consumed entries); standalone `repro.spec.ts` exporter (`packages/replay/src/spec-export.ts`) with inlined key normalization aligned to `@reprobox/shared`, baseline-resolved locator tiers with fallback comments, `BASE_URL` parameterization, healthy-behavior assertions, and `export-manifest.json` self-check; and `@reprobox/cli` (`apps/cli/src/index.ts`) supporting `run`, `verify`, `prune`, `export`, `inspect`, and `upload` with documented exit codes 0–4. Next milestone is M6 (server, SSRF guard, SQLite/Drizzle DB, dashboard, and Dockerfile).

```text
> reprobox@ lint D:\PROJECTS\REPROX
> eslint .

> reprobox@ typecheck D:\PROJECTS\REPROX
> tsc --noEmit

> reprobox@ test D:\PROJECTS\REPROX
> vitest run

 ✓ packages/shared/src/version.test.ts (1 test) 6ms
 ✓ packages/replay/src/classify.test.ts (6 tests) 12ms
 ✓ packages/replay/src/locators.test.ts (3 tests) 109ms
 ✓ packages/shared/src/schema.test.ts (6 tests) 62ms
 ✓ packages/replay/src/oracle.test.ts (2 tests) 13ms
 ✓ packages/replay/src/stubs.test.ts (2 tests) 18ms
 ✓ packages/shared/src/normalize.test.ts (4 tests) 82ms
 ✓ packages/shared/src/scrub.test.ts (7 tests) 161ms
 ✓ packages/replay/src/spec-export.test.ts (2 tests) 188ms
 ✓ packages/replay/src/prune.test.ts (3 tests) 19ms
 ✓ apps/cli/src/index.test.ts (4 tests) 82ms

 Test Files  11 passed (11)
      Tests  40 passed (40)

> reprobox@ build D:\PROJECTS\REPROX
> pnpm -r --if-present build
apps/demo-shop build: Done
apps/extension build: Done
apps/cli build: dist/index.js 65.54 kB

> reprobox@ e2e D:\PROJECTS\REPROX
> playwright test
  15 passed (1.9m)
```

## M6 server, dashboard, and Docker

Implemented Fastify 5 backend (`apps/server`) with Drizzle ORM + SQLite committed migrations (`apps/server/drizzle/0000_init.sql`), `p-queue` job runner reusing one Chromium process with isolated contexts and 700 MB RAM / timeout guards, strict SSRF guard (`apps/server/src/ssrf.ts` blocking loopback/private/link-local/CGNAT/ULA/IPv4-mapped IPv6/cloud metadata with `ALLOW_PRIVATE_TARGETS=false` default), JSON depth/size bounds, rate limits, delete/share token hashing, SSE progress streaming, spec ZIP export, and optional Gemini summary (`apps/server/src/gemini.ts`). Built React 18 + Tailwind + TanStack Query + local Shiki dashboard (`apps/web`) with uploader, synchronized step timeline, network/console/spec/history tabs, before/after split slider + pixelmatch diff overlay, CLI localhost callout, and read-only share route. Verified end-to-end inside `mcr.microsoft.com/playwright:v1.66.0-noble` running as `pwuser` and via Playwright E2E. Next milestone is M7 (benchmark suite).

```text
> docker build -t reprobox-server:m6 . && container upload -> baseline -> verify -> spec
DOCKER_GATE_OK: bnd_GGhWdveA5RWu REPRODUCED VERIFIED_FIXED zipBytes: 5622

> reprobox@ lint && typecheck && test
Test Files  13 passed (13)
     Tests  76 passed (76)

> reprobox@ e2e
  16 passed (1.9m)
```

## M7 real-world benchmarks and iteration

Built `benchmarks/run.mjs`, `benchmarks/bench.ts`, and a self-hosted pre-fix/post-fix Shadow DOM + XHR + SSR target (`benchmarks/real-apps/conduit-mini.ts`). Running `pnpm bench` exposed three real bugs:
1. `verify-stubbed` and `spec-export.ts` previously served the recorded `htmlSnapshot` on `ssrHint` targets even when verifying a patched URL, masking HTML/SSR fixes (`Conduit Mini`: `PARTIAL_FIX` -> fixed to `VERIFIED_FIXED` and `VERIFIED`).
2. `determinism.ts` used `context.addInitScript(fn)` which failed under `tsx`/`esbuild` `keepNames` (`ReferenceError: __name is not defined`); switched to self-contained `buildInitScript(...)` string output.
3. `apps/extension/src/main-world.ts` formatted console error objects via `String(arg)` (`[object Object]`) and allowed `console.warn` to set `failureOracle.signature`; switched to JSON formatting, separate `level: "error" | "warn"`, and canonical quote/colon normalization in `signatureMatches`, bringing `Practice Software Testing` from `NOT_REPRODUCED` to `REPRODUCED (3/3)`.

Re-ran `pnpm bench`, achieving `7/7` baseline `REPRODUCED (3/3)` and `3/3` `VERIFIED_FIXED` across self-hosted and live public targets (`benchmarks/bench-results.json`, `benchmarks/BENCHMARKS.md`).

```text
# ReproBox Benchmark Results
Generated: 2026-12-12T16:20:27.514Z · Sample size: 7 scenarios (7/7 baseline REPRODUCED)

| Scenario | Type | Steps (Orig → Pruned) | Redacted | Baseline | Verify | Spec Check | Failure Cause | Duration |
| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |
| Demo Shop: Checkout 500 Crash | self-hosted | 8 → 2 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 42.8s |
| Demo Shop: Silent $NaN Bug | self-hosted | 5 → 2 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 30.5s |
| Demo Shop: Drifted Locator | self-hosted | 8 → - | 1 | REPRODUCED (3/3) | LOCATOR_DRIFT | N/A | none | 12.5s |
| Conduit Mini: Shadow DOM + XHR + SSR | self-hosted | 2 → 1 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 18.2s |
| Playwright TodoMVC (public) | public-live | 4 → 2 | 0 | REPRODUCED (3/3) | N/A | N/A | none | 11.8s |
| SauceDemo Login Error (public) | public-live | 3 → 3 | 2 | REPRODUCED (3/3) | N/A | N/A | none | 11.0s |
| Practice Software Testing (public) | public-live | 3 → 1 | 36 | REPRODUCED (3/3) | N/A | N/A | none | 21.8s |

> reprobox@ test: Test Files 14 passed (14), Tests 77 passed (77)
> reprobox@ e2e: 16 passed (1.9m)
```

## M8 ship prep, extension release zip, CI, README, and clean-room audit

Updated `.github/workflows/ci.yml` to run install, lint, typecheck, unit tests, build, `playwright install --with-deps chromium`, E2E tests, and trace upload on failure. Added `apps/extension/package-zip.mjs` (`pnpm package:extension`) producing `apps/extension/reprobox-extension.zip`, the original server and demo-shop hosting blueprint (now retired), and comprehensive `README.md` with quickstart, Mermaid architecture diagram, honest scope/limits, security model, measured benchmark table, Chrome load-unpacked steps, and CLI reference. Verified fresh-clone clean-room audit from `README.md` in `84.56s` (`< 3 minutes`).

### Hosting follow-up (superseded)
The original hosting plan was retired when the project moved to AWS EC2. See the current [deployment instructions](README.md#aws-ec2).

```text
> pnpm package:extension
Packaged reprobox-extension.zip (10 files)

> reprobox@ lint && typecheck && test
Test Files  14 passed (14)
     Tests  77 passed (77)

> reprobox@ e2e
  16 passed (1.9m)

> clean-room clone audit
Status: REPRODUCED (3/3 hits)
Status: VERIFIED_FIXED
CLEAN_ROOM_OK elapsedSec=84.56
```

## Local release follow-up · 2026-12-13

**Done** Updated the dashboard, upload flow, recent recordings and replay inspector. Checked the rendered dashboard, upload dialog, bundle and comparison views at 390, 768 and 1440 px in Chromium. Added local-only benchmarking. Hardened management authorization, replay routing, redaction, storage and pruning. Rebuilt the extension.

**Decisions** Keep the existing m8 milestone intact. Serve the demo and dashboard on loopback. Use masked card strings and reject valid card numbers. The sample player uses the checkout fixture and captured frames. Server replays block redirects and WebSockets. The Chrome recording check was confirmed by the user.

**Gate excerpts** Ubuntu 24.04 under WSL, Node 22. Build, packaging, lint, typecheck, unit and browser tests exited 0. The browser run included six cases from the existing untracked predeployment suite.

```text
apps/web build: Done
apps/cli build: Done
apps/server build: Done
Packaged reprobox-extension.zip (10 files)

 Test Files  14 passed (14)
      Tests  80 passed (80)

Running 22 tests using 6 workers
  22 passed (1.8m)

> node benchmarks/run.mjs --local

Generated: 2026-12-13T12:25:39.260Z · Sample size: 4 scenarios (4/4 baseline REPRODUCED)

| Scenario | Type | Steps (Orig → Pruned) | Redacted | Baseline | Verify | Spec Check | Failure Cause | Duration |
| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |
| Demo Shop: Checkout 500 Crash | self-hosted | 8 → 2 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 38.0s |
| Demo Shop: Silent $NaN Bug | self-hosted | 5 → 2 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 27.6s |
| Demo Shop: Drifted Locator | self-hosted | 8 → - | 1 | REPRODUCED (3/3) | LOCATOR_DRIFT | N/A | none | 12.3s |
| Conduit Mini: Shadow DOM + XHR + SSR | self-hosted | 2 → 1 | 1 | REPRODUCED (3/3) | VERIFIED_FIXED | VERIFIED | none | 14.4s |
```

**Next and blockers** No local blocker. Public deployment and external benchmarks remain outside the requested release.

## Dashboard sections · 2026-12-13

Added a three-step guide, keyboard-accessible FAQ and dashboard footer. The cube uses the current theme accent. Verified the new sections at 320, 390, 768 and 1440 px in both themes. No overflow or local blockers. Kept the release local.

Gate excerpts from the web build, typecheck, lint, dashboard Playwright test and live mobile smoke check (all exited 0)

```text
✓ built in 6.83s
> tsc --noEmit
> eslint .
  ✓  1 e2e/m6.spec.ts:9:1 › dashboard upload, baseline replay, verify-fix slider, and spec download (12.5s)

  1 passed (16.8s)
Mobile footer upload dialog visible: true
```

## Dashboard motion · 2026-12-13

Added entrance and scroll transitions, a drawn headline accent, sample playback timing and step tracking. Verified the live dashboard in Chromium at four widths and adjusted the narrow header. No new dependencies or local blockers.

Gate excerpts (web build, typecheck, lint, dashboard E2E and reduced-motion smoke test)

```text
✓ built in 3.97s
> tsc --noEmit
> eslint .
  ✓  1 e2e/m6.spec.ts:9:1 › dashboard upload, baseline replay, verify-fix slider, and spec download (14.6s)

  1 passed (16.9s)
320 reduced active animations 0
768 reduced active animations 0
1440 reduced active animations 0
390 reduced active animations 0
```

## Chrome recorder popup · 2026-12-13

Applied the dashboard palette, local fonts, grid and pixel artwork to the popup. Added a persistent theme control, elapsed recording time, four preview counts, upload feedback and separate copy actions. The popup follows reduced-motion preferences. Checked light, dark, blocked page, recording, export and local upload states in Chromium. The browser suite includes the six existing local predeployment cases.

Gate excerpts from packaging, Chromium, typecheck, lint and archive verification

```text
Packaged reprobox-extension.zip (14 files)
  8 passed (57.4s)
> tsc --noEmit
> eslint .
14 packaged files match local dist
```

No local blocker. Reload the unpacked extension in Chrome to pick up the new build. No publishing performed.

## Floating recorder toolbar · 2026-12-13

Replaced the fixed corner controls with a movable bottom toolbar in the existing closed shadow root. It follows the popup theme, uses bundled Inter, and shows elapsed time, steps, selection guidance and stop errors. Added keyboard positioning and Escape to leave selection. Checked both color modes, narrow layouts, dragging, selection, direct stop and cancellation in local Chromium. The export test checks that toolbar interactions leave the action count unchanged.

Gate excerpts from the local package, browser suite including the six predeployment cases, typecheck, lint and toolbar checks

```text
Packaged reprobox-extension.zip (14 files)
  8 passed (59.2s)
> tsc --noEmit
> eslint .
Steps after toolbar stop: 2
Cancel cleared recording: true
14 packaged files match local dist
```

No local blockers. Reload the unpacked extension before the next recording. Public release remains out of scope.

## CI dashboard replay · 2026-12-16

Run 49743743465 showed an infrastructure error on Ubuntu 26.04. The test queried the recent-bundle list without browser history and lost the run details. Read the baseline ID from the upload response instead. Probe sandboxed Chromium before E2E and handle a namespace denial with a runner-only profile for the headless shell. Keep all assertions, timeouts and server defaults in place.

Clean Ubuntu 24.04 checkout, local gate excerpts

```text
> eslint .
> tsc --noEmit
 Test Files  14 passed (14)
      Tests  80 passed (80)
PROFILE_SYNTAX_OK
  1 passed (24.2s)
```

The original dashboard test also passed locally. Verify the hosted runner and full suite on push.

## Demo shop workflows · 2026-12-16

Built separate original and patched shop bundles. Coupon errors now reach the React renderer and quantity changes recalculate the line total. Added whitespace-sensitive search, ZIP-based shipping and cross-year order sorting, with scenario links at /scenarios. Saved demo orders are scoped to one tab. The API data remains local and seeded. The two original recordings and three new extension-recorded workflows all reproduced three times and verified against the patched build. The Bug Lab suite shares its recording helper with the shop tests.

Local Ubuntu gate excerpts

```text
> tsc --noEmit
> eslint .
 Test Files  14 passed (14)
      Tests  80 passed (80)
Running 27 tests using 3 workers
  27 passed (1.8m)
```

The Windows builds served the original on 4000, the patch on 4001 and the changed locator on 4002. No blockers. No public deployment or payment processing.

## Developer reports and DevTools AI · 2026-12-18

Added replay-aware reports with an action sequence, evidence, timeline link, debugging checks, verification guidance and copy/download controls. The new Chrome DevTools panel reviews the latest recording for the inspected tab, a file or recent failed requests. Local reports work without Gemini. The panel accepts a temporary personal key. Dashboard generation uses a separate server key, requires the management token and caches the answer with the bundle. Both paths preview limited evidence and validate five response fields. Added provider key scrubbing and a loopback dashboard launcher.

Local Ubuntu and Windows gate excerpts

```text
> eslint .
> tsc --noEmit
 Test Files  15 passed (15)
      Tests  85 passed (85)
apps/server build: Done
Running 28 tests using 3 workers
  28 passed (1.8m)
Packaged reprobox-extension.zip (22 files)
22 archive entries match dist
No configured key in web, server or extension builds
```

Verified the ReproBox panel in Chromium DevTools with the local checkout failure and a recording from the inspected tab. Live Gemini checks used synthetic checkout evidence in the panel and dashboard. Automated provider calls were intercepted. A repeat run exposed an ambiguous request locator after improving report wording. Separate report, Network and Console assertions now pass.

Windows dashboard smoke output

```text
POST status 201
Dashboard REPRODUCED · 3/3 matching runs
POST status 200
report sections: [
  'AI hypothesis · verify against your code',
  'Supporting evidence',
  'DevTools checks',
  'Suggested fix',
  'Regression checks'
]
```

No local blockers. Vite still warns about web chunks above 500 kB. Next steps in docs/DEVTOOLS.md cover credential rotation, permission and privacy review, icons, staging and a limited Chrome Web Store pilot. No public submission or deployment.

## Dashboard Gemini diagnostics · 2026-12-18

Verified the configured gemini-3.5-flash-lite model supports generateContent and validates the local shop evidence. The old generic message discarded the reason for failure. The original error remains unknown. Kept the working model, added bounded retries for temporary server errors and separate guidance for model availability, access, quota, timeout, invalid replies, dashboard limits and upload ownership. The dashboard accepts a replacement management token without requiring a reload. Server logs retain a reason code without raw provider errors. Added offline provider tests and browser coverage for correcting a rejected token.

Local Ubuntu gate excerpts

```text
> eslint .
> tsc --noEmit
 Test Files  15 passed (15)
      Tests  86 passed (86)
apps/server build: Done
Running 28 tests using 3 workers
  28 passed (1.8m)
```

Isolated Windows dashboard check with the pruned local shop recording

```text
Replay REPRODUCED · 3/3 matching runs
AI status 200 ok
Report verified 5 AI sections
New dashboard messages served: True
Old generic error absent: True
```

The original local dashboard was restarted after its queue drained. No public deployment. Reload open tabs to pick up the revised messages.

## Extension upload and dashboard CI · 2026-12-19

Investigated GitHub Actions run 50514688833 on bf7ccd7. Chromium's sandbox probe recovered before the tests started. The popup stayed at Recording ready, and the dashboard timed out after displaying the verified fix. Both flows passed on an initial local rerun. Delaying the packaged defaults request in Chromium reproduced a settings race that silently saved the wrong upload server.

Disabled editing and saving during settings initialization and persistence. The popup test now delays the real defaults read, checks the saved origin, and requires a 201 response from the intended server before checking the receipt. The dashboard test closes its page before awaiting server shutdown to release browser connections. Kept the original assertions and test time limits. Rebuilt the tracked extension ZIP.

Chromium settings check before and after the fix

```text
Field disabled while waiting for defaults: false
Saved intended origin: false
Field disabled while waiting for defaults: true
Saved intended origin: true
```

Local Ubuntu gate and Windows package excerpts

```text
> eslint .
> tsc --noEmit
 Test Files  15 passed (15)
      Tests  87 passed (87)
apps/server build: Done
Running 29 tests using 2 workers
  29 passed (2.6m)
Packaged reprobox-extension.zip (24 files)
24 archive entries match dist
```

No local blockers. The previous dashboard timeout was intermittent, so confirm both flows on the hosted runner after push.

## AWS EC2 deployment cleanup · 2026-12-20

Removed the retired Render blueprint, its server URL fallback and obsolete hosting instructions. The server now uses the explicit application setting, PUBLIC_URL or the local default. Kept the EC2 workflow, Docker image and Compose configuration. Added upload link tests for a configured HTTPS origin and the local default. The local case failed before the fix when a stale provider URL was present. Both cases passed with the same environment after the fix.

Clean Ubuntu build from the staged source, Node 22, frozen dependency lockfile

```text
> eslint .
> tsc --noEmit
 Test Files  15 passed (15)
      Tests  89 passed (89)
apps/server build: Done
Packaged reprobox-extension.zip (24 files)
Running 29 tests using 2 workers
  29 passed (2.7m)
```

No local blockers. Verify hosted CI and the separate EC2 deployment step after pushing.
