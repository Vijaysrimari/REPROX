# ReproBox developer reports and extension deployment plan

The developer report is available without a key. It lists observations, the associated action when known, checks to run and a verification plan. The dashboard adds replay results. Gemini can suggest a cause, supporting evidence, DevTools checks, a fix and regression cases. Confirm its suggestions against source code and a fresh replay.

## Run locally

Use Node 22 and pnpm 10.28.0 from the repository root. For a fresh checkout, run these commands.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
pnpm package:extension
```

For the local shop only, set these entries in the root `.env`. Keep existing credentials private. Use a separate, restricted Gemini key for the dashboard if you want **Explain with AI**. Leave the key empty for offline analysis.

```dotenv
PORT=8790
PUBLIC_URL=http://127.0.0.1:8790
DATA_DIR=./data/local-dashboard
ALLOW_PRIVATE_TARGETS=true
GEMINI_API_KEY=
```

Run `pnpm demo` and `pnpm dashboard` in separate terminals. Restart the dashboard after changing its environment or rebuilding. Use only trusted recordings with private targets enabled. Keep this setting off on shared servers.

## Test in Chrome

1. Open `chrome://extensions`, turn on Developer mode and load `apps/extension/dist` unpacked. For an existing installation, click its reload icon. Refresh the shop tab and reopen DevTools.
2. Open [the original shop](http://127.0.0.1:4000/scenarios) and choose checkout. Open DevTools before reproducing the issue so Network captures the request. Start **Reload and record** in the extension. Apply coupon `EXPIRED`. Stop recording and download the file.
3. Open **ReproBox** in DevTools. Look under **»** if the tab is hidden. Choose **Load recording** while inspecting the same tab. This works for the latest completed recording in this browser session. Alternatively choose **Open .repro** and select the downloaded file or [the checkout fixture](../fixtures/golden/checkout.repro). The file limit is 25 MiB.
4. Confirm the local report identifies the failed coupon request and the missing discount information. **Analyze with Gemini** should be disabled without a key. Choose **Inspect network** to review up to 20 recent failed HTTP requests, including requests with no response. Expect a POST to `/api/coupons/apply` with HTTP 500. This snapshot has no replay verdict. Load the recording again for step context.
5. Choose an investigation goal and expand **Preview data sent to Google**. Check that the coupon, full URL, headers and response bodies are absent. Enter your own [Gemini API key](https://aistudio.google.com/apikey), then select **Analyze with Gemini**. Expect a hypothesis, evidence, DevTools checks, a suggested fix and regression checks. Google usage may incur charges.
6. Select **Copy developer report**. Check the text before sharing, especially element labels and marked text. Use **Forget key** or close DevTools. Reopen it and confirm the key is empty. Try an invalid key or disconnect briefly and retry. The local report should remain usable.
7. Test a silent failure by changing notebook quantity to 2 in the cart. Use **Mark as wrong** on the invalid total before stopping. Verify that the report describes the marked value and recommends inspecting number conversions. Repeat with [the other shop workflows](../README.md#five-shop-scenarios).

## Test the dashboard and verify a change

1. Open [the local dashboard](http://127.0.0.1:8790). Upload the recording or the checkout fixture in the dashboard so the owner controls are available in this browser. If uploading via the extension instead, set the upload server in Options to the dashboard origin first. Its default is `http://localhost:8787`. Save the private management token.
2. Wait for the baseline to finish. With the golden checkout fixture, look for **3/3 matching runs** and **Inspect step 8**. Compare the screenshot, Network response and Console. Check the downloaded report for the action sequence and replay status.
3. In the owner view, preview the evidence and choose **Explain with AI**. The server uses its own key. The answer is cached with the bundle and visible to readers of its share link. A missing key hides the generation action. A failed request leaves the local report available.
4. Check the coupon handler in Sources. Pause on exceptions, inspect the response shape before reading `discountCents`, and compare a valid coupon. A 500 alone cannot identify the faulty line. Verify that the client handles an absent discount and the server returns the intended expiry response.
5. Use **Verify Fix** against `http://127.0.0.1:4001`. Check the recorded responses in stubbed mode and use Live for server changes. Confirm checkout stays open, displays “Coupon expired” and still accepts `SAVE2`.

### Troubleshooting dashboard analysis

Open the same dashboard origin and browser profile used to upload the recording. If the management token is missing or rejected, paste the 32-character token from the upload receipt in the password field. If you lost it, upload the saved file again. Keep Gemini keys out of this field.

The dashboard distinguishes its own rate limit from a Gemini quota error. For a model error, check the server's `GEMINI_MODEL` and whether the key can call that model. For an access error, check the server's `GEMINI_API_KEY` and project permissions. Restart the dashboard after changing its environment. For a timeout or invalid answer, retry after a short wait. The server automatically retries a Gemini HTTP 500, 502 or 503 once within the ten-second limit. Only validated answers are cached.

## Data boundaries

The panel keeps the personal key in its password field for the open session. It sends it in a request header directly to Google on explicit analysis. ReproBox does not save it in extension storage or send it to the dashboard. **Clear** removes the loaded evidence and key. Changing the loaded source cancels the current analysis. A browser-side key remains accessible to the person operating that browser. Never distribute a developer-owned key in an extension.

Both AI paths send analysis instructions and a reduced evidence object. This may include action types, element types, a missing property name, input shape clues, route patterns, status codes and a replay verdict when available. The panel also sends the selected goal. Review the preview and your organization's data policy before proceeding. Local reports can include more context than the AI preview. Never include keys, management tokens or sensitive recordings in public issues.

## Deployment plan for 0.2.0

| Phase | Work and release criteria |
| --- | --- |
| 1. Prepare | Rotate any key shared during development. Separate development, staging and production credentials. Restrict the server key to the required API and set quotas and billing alerts. Keep the personal DevTools key optional and user supplied. Review [Google's API key guidance](https://ai.google.dev/gemini-api/docs/api-key). |
| 2. Stage the service | For hosted uploads, deploy to a separate HTTPS origin with persistent storage, explicit retention, restricted access, browser isolation and outbound network controls. Keep the SSRF guard enabled and `ALLOW_PRIVATE_TARGETS=false`. Test upload limits, owner authorization, share links, expiration, deletion, cache cleanup and rate limits. Decide whether to retain the localhost default or configure the reviewed HTTPS origin before packaging. Local DevTools analysis works without this service. |
| 3. Review permissions and privacy | Review the necessity of `<all_urls>`, all-frame capture, scripting, storage, tabs, activeTab and alarms. Document why capture starts at document load. Evaluate narrower access and test cross-frame recording. Publish a privacy policy covering recording, redaction limits, direct Gemini requests, dashboard uploads, storage, retention, sharing and deletion. Align the listing's data disclosures with the actual build. Review [Chrome Web Store policies](https://developer.chrome.com/docs/webstore/program-policies/policies). |
| 4. Qualify the build | Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e` and `pnpm package:extension`. Verify the ZIP has a root manifest, packaged scripts and no credentials, environment files or recordings. Test a clean Chrome profile, upgrade from the previous version, denied permissions, recording across navigation, offline use, failed keys and quota limits. Automated Gemini responses are intercepted. Use only synthetic data for live tests. |
| 5. Review and pilot | Add branded PNG manifest icons and prepare listing screenshots, support contact, permission explanations, privacy URL and reviewer steps with a synthetic bundle. Follow the [Chrome Web Store publishing guide](https://developer.chrome.com/docs/webstore/publish). After approval from the project owner, upload `apps/extension/reprobox-extension.zip` to the developer dashboard for a limited pilot. Verify both AI paths and the non-AI flow before widening distribution. |
| 6. Operate and recover | Track aggregate failures, timeouts, quota errors and replay regressions without retaining prompts, keys or page data. Keep the prior reviewed source and artifact. Pause rollout on a privacy issue, disable server AI by removing its credential and restarting, and ship corrected or previously working extension code with a higher version. Server configuration cannot disable the direct DevTools integration. |

No public release is required to run the local checks.
