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
