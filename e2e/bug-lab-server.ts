import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";

export type BugLabVariant = "buggy" | "fixed";

export interface BugLabServers {
  buggyUrl: string;
  fixedUrl: string;
  close: () => Promise<void>;
}

function layout(
  variant: BugLabVariant,
  title: string,
  body: string,
  headExtra = "",
): string {
  const badgeColor = variant === "buggy" ? "#b91c1c" : "#15803d";
  return `<!doctype html>
<html lang="en" data-variant="${variant}">
<head>
  <meta charset="utf-8" />
  <title>ReproBox Bug Lab (${variant}) — ${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 760px; margin: 2rem auto; padding: 0 1rem; color: #0f172a; background: #f8fafc; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #cbd5e1; padding-bottom: .75rem; margin-bottom: 1.5rem; }
    .badge { color: #fff; background: ${badgeColor}; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; text-transform: uppercase; }
    .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 1.25rem; margin-bottom: 1rem; }
    label { display: block; margin: .6rem 0; font-size: 14px; }
    input, select { display: block; margin-top: .25rem; padding: .45rem .6rem; border: 1px solid #94a3b8; border-radius: 6px; min-width: 260px; }
    input[type="checkbox"] { display: inline-block; min-width: auto; margin-right: .4rem; }
    button { margin-top: .6rem; margin-right: .5rem; padding: .5rem .9rem; border: 0; border-radius: 6px; background: #0f172a; color: #fff; cursor: pointer; }
    button.secondary { background: #475569; }
    a.nav { color: #0f172a; font-weight: 600; text-decoration: none; }
    .hint { font-size: 13px; color: #475569; margin-bottom: 1rem; }
    [role="status"] { margin-top: .75rem; font-weight: 600; }
    iframe { width: 100%; height: 150px; border: 1px solid #94a3b8; border-radius: 8px; background: #fff; }
  </style>
  ${headExtra}
</head>
<body>
  <header>
    <a class="nav" href="/">ReproBox v1 Pre-Deployment Bug Lab</a>
    <span class="badge">${variant}</span>
  </header>
  ${body}
</body>
</html>`;
}

function renderIndex(variant: BugLabVariant): string {
  const cases = [
    [
      "promise-crash",
      "1. Unhandled Promise Rejection + fetch 500 + Secret Scrubbing + Checkbox",
    ],
    [
      "console-ssr",
      "2. console.error + Double-Click + Enter Key + SSR (__NEXT_DATA__)",
    ],
    ["xhr-503", "3. XHR HTTP 503 Only (failedRequests oracle + Verify-Live)"],
    [
      "shadow-mark",
      "4. Open Shadow DOM + Masked Input + Silent Wrong Text (Mark as wrong + Prune)",
    ],
    ["iframe-crash", "5. Same-Origin iframe Crash + Blank Body"],
    [
      "unreplayable-blank",
      "6. Unreplayable SSE/Beacon Detection + Blank Element (Mark as wrong)",
    ],
  ];
  const links = cases
    .map(
      ([slug, label]) =>
        `<li><a href="/case/${slug}" data-testid="link-${slug}">${label}</a></li>`,
    )
    .join("");
  return layout(
    variant,
    "All v1 Bug Scenarios",
    `<div class="card">
      <h1>All Extension-Reproducible v1 Scenarios</h1>
      <p class="hint">Pick any scenario, click <strong>Reload and record</strong> in the ReproBox extension, reproduce the step, then Stop and verify against the <code>fixed</code> server.</p>
      <ul style="line-height:2">${links}</ul>
    </div>`,
  );
}

function renderCase(
  variant: BugLabVariant,
  slug: string,
): { html: string } | null {
  switch (slug) {
    case "promise-crash":
      return {
        html: layout(
          variant,
          "Promise Crash + Scrubbing",
          `<div class="card">
            <h2>1. Async Payment Promise Crash &amp; Secret Scrubbing</h2>
            <p class="hint">Fill credentials (scrubbed locally), check confirmation, and click Pay. Buggy build rejects an unhandled Promise on 500.</p>
            <label>Email <input data-testid="email" type="email" placeholder="name@company.com" /></label>
            <label>Password <input data-testid="password" type="password" autocomplete="current-password" /></label>
            <label>Card <input data-testid="card" autocomplete="cc-number" /></label>
            <label><input type="checkbox" data-testid="agree" />Confirm payment terms</label>
            <button data-testid="pay-btn">Submit Payment</button>
            <p role="status" data-testid="pay-status"></p>
          </div>
          <script>
            const variant = ${JSON.stringify(variant)};
            document.querySelector('[data-testid="pay-btn"]').addEventListener('click', () => {
              const queryToken = ['raw', 'query', 'secret', '9876543210abcdef'].join('_');
              fetch('/api/pay?token=' + queryToken, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk_live_demo_secret_token_999' },
                body: JSON.stringify({ card: document.querySelector('[data-testid="card"]').value, at: new Date().toISOString() })
              }).then(async (res) => {
                const payload = await res.json();
                if (!res.ok && variant === 'buggy') {
                  document.querySelector('[data-testid="pay-status"]').textContent = payload.receipt.receiptId;
                  return;
                }
                document.querySelector('[data-testid="pay-status"]').textContent = res.ok ? 'Paid' : 'Payment declined safely';
              });
            });
          </script>`,
        ),
      };

    case "console-ssr": {
      const nextData = JSON.stringify({
        props: { pageProps: { userToken: "ghp_1234567890abcdefghijklmnop" } },
      });
      return {
        html: layout(
          variant,
          "console.error + dblclick + Enter + SSR",
          `<div class="card">
            <h2>2. console.error + Double-Click + Enter + SSR Hint</h2>
            <p class="hint">Double-click the row to edit, type a name, and press Enter. Buggy build logs console.error without throwing.</p>
            <div data-testid="rename-row" role="button" tabindex="0" style="padding:.6rem;border:1px dashed #64748b;cursor:pointer;">Double-click row to rename</div>
            <input data-testid="rename-input" hidden placeholder="New display name" />
            <p role="status" data-testid="rename-status"></p>
          </div>
          <script>
            const variant = ${JSON.stringify(variant)};
            const row = document.querySelector('[data-testid="rename-row"]');
            const input = document.querySelector('[data-testid="rename-input"]');
            const status = document.querySelector('[data-testid="rename-status"]');
            row.addEventListener('dblclick', () => { input.hidden = false; input.focus(); });
            input.addEventListener('keydown', (e) => {
              if (e.key !== 'Enter') return;
              if (variant === 'buggy') {
                console.error('SaveProfileError: invalid schema for profile');
                status.textContent = 'Save failed';
              } else {
                status.textContent = 'Saved profile: ' + input.value;
              }
            });
          </script>`,
          `<script id="__NEXT_DATA__" type="application/json">${nextData}</script>`,
        ),
      };
    }

    case "xhr-503":
      return {
        html: layout(
          variant,
          "XHR 503 Only (Verify-Live)",
          `<div class="card">
            <h2>3. XHR Failed Request Only (Verify with Live Mode)</h2>
            <p class="hint">Click Sync Now. Buggy server returns HTTP 503 via XMLHttpRequest with zero console errors; use Verify-Live on the fixed URL to see 200 OK.</p>
            <button data-testid="sync-btn">Sync Now</button>
            <p role="status" data-testid="sync-status">Idle</p>
          </div>
          <script>
            document.querySelector('[data-testid="sync-btn"]').addEventListener('click', () => {
              const xhr = new XMLHttpRequest();
              xhr.open('POST', '/api/sync');
              xhr.setRequestHeader('Content-Type', 'application/json');
              xhr.setRequestHeader('x-api-key', 'AIzaSyDemoApiKey1234567890123456');
              xhr.addEventListener('loadend', () => {
                document.querySelector('[data-testid="sync-status"]').textContent = 'Sync HTTP ' + xhr.status;
              });
              xhr.send(JSON.stringify({ ts: Date.now() }));
            });
          </script>`,
        ),
      };

    case "shadow-mark":
      return {
        html: layout(
          variant,
          "Open Shadow DOM + Masked Input + Silent Bug",
          `<div class="card">
            <h2>4. Open Shadow DOM + Masked Input + Silent Wrong Text</h2>
            <p class="hint">Optional steps test pruning: toggle checkbox / Preview Info, enter promo code inside the open Shadow DOM, click Calculate, then use <strong>Mark as wrong</strong> on <code>Promo result: NaN% off</code>.</p>
            <promo-widget></promo-widget>
          </div>
          <script>
            const variant = ${JSON.stringify(variant)};
            class PromoWidget extends HTMLElement {
              constructor() {
                super();
                const shadow = this.attachShadow({ mode: 'open' });
                shadow.innerHTML = \`
                  <label><input type="checkbox" data-testid="noise-check" />Include newsletter</label>
                  <button type="button" data-testid="noise-btn">Preview terms</button>
                  <p data-testid="noise-msg"></p>
                  <label>Promo code <input data-mask="true" data-testid="promo-input" placeholder="SAVE20" /></label>
                  <button type="button" data-testid="calc-promo">Calculate Discount</button>
                  <p data-testid="promo-result"></p>
                \`;
                shadow.querySelector('[data-testid="noise-btn"]').addEventListener('click', () => {
                  shadow.querySelector('[data-testid="noise-msg"]').textContent = 'Terms checked';
                });
                shadow.querySelector('[data-testid="calc-promo"]').addEventListener('click', () => {
                  shadow.querySelector('[data-testid="promo-result"]').textContent =
                    variant === 'buggy' ? 'Promo result: NaN% off' : 'Promo result: 20% off';
                });
              }
            }
            customElements.define('promo-widget', PromoWidget);
          </script>`,
        ),
      };

    case "iframe-crash":
      return {
        html: layout(
          variant,
          "Same-Origin Iframe Crash",
          `<div class="card">
            <h2>5. Same-Origin Iframe Action + Page Crash</h2>
            <p class="hint">Click Confirm outside, then click Render Preview inside the same-origin iframe below.</p>
            <button data-testid="outer-ready">Enable Frame</button>
            <iframe src="/iframe-child" title="Preview frame"></iframe>
          </div>
          <script>
            document.querySelector('[data-testid="outer-ready"]').addEventListener('click', () => {
              document.querySelector('[data-testid="outer-ready"]').textContent = 'Frame Enabled';
            });
          </script>`,
        ),
      };

    case "iframe-child":
      return {
        html: `<!doctype html><html lang="en"><body style="font-family:system-ui;padding:12px;">
          <button data-testid="iframe-run">Render Preview</button>
          <p data-testid="iframe-status">Waiting</p>
          <script>
            const variant = ${JSON.stringify(variant)};
            document.querySelector('[data-testid="iframe-run"]').addEventListener('click', () => {
              if (variant === 'buggy') {
                document.body.innerHTML = '';
                throw new Error('IframeRenderCrash: renderer is null');
              }
              document.querySelector('[data-testid="iframe-status"]').textContent = 'Preview ready';
            });
          </script>
        </body></html>`,
      };

    case "unreplayable-blank":
      return {
        html: layout(
          variant,
          "Unreplayable SSE/Beacon + Blank Box",
          `<div class="card">
            <h2>6. Unreplayable SSE/Beacon + Blank Element Mark</h2>
            <p class="hint">Click Connect &amp; Clear. Buggy build leaves the status box blank; use <strong>Mark as wrong</strong> on the empty bordered box.</p>
            <button data-testid="connect-btn">Connect &amp; Clear</button>
            <div id="live-box" data-testid="live-box" style="margin-top:.75rem;min-height:28px;min-width:180px;padding:6px;border:1px solid #94a3b8;border-radius:6px;">Initial state</div>
          </div>
          <script>
            const variant = ${JSON.stringify(variant)};
            document.querySelector('[data-testid="connect-btn"]').addEventListener('click', () => {
              navigator.sendBeacon('/api/beacon', 'ping');
              const es = new EventSource('/api/sse');
              es.addEventListener('open', () => es.close(), { once: true });
              document.querySelector('#live-box').textContent =
                variant === 'buggy' ? '' : 'Status: Connected';
            });
          </script>`,
        ),
      };

    default:
      return null;
  }
}

function readBody(req: IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    req.on("data", () => undefined);
    req.on("end", () => resolve());
  });
}

async function handleRequest(
  variant: BugLabVariant,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;

  if (req.method === "GET" && path === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(renderIndex(variant));
    return;
  }
  if (
    req.method === "GET" &&
    (path.startsWith("/case/") || path === "/iframe-child")
  ) {
    const slug =
      path === "/iframe-child" ? "iframe-child" : path.slice("/case/".length);
    const page = renderCase(variant, slug);
    if (!page) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(page.html);
    return;
  }
  if (req.method === "POST" && path === "/api/pay") {
    await readBody(req);
    res.writeHead(variant === "buggy" ? 500 : 200, {
      "Content-Type": "application/json",
    });
    res.end(
      variant === "buggy"
        ? JSON.stringify({ error: "GatewayTimeout" })
        : JSON.stringify({ receipt: { receiptId: "rcpt_ok" } }),
    );
    return;
  }
  if (req.method === "POST" && path === "/api/sync") {
    await readBody(req);
    res.writeHead(variant === "buggy" ? 503 : 200, {
      "Content-Type": "application/json",
    });
    res.end(
      variant === "buggy"
        ? JSON.stringify({ error: "BackendUnavailable" })
        : JSON.stringify({ ok: true }),
    );
    return;
  }
  if (req.method === "POST" && path === "/api/beacon") {
    await readBody(req);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET" && path === "/api/sse") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write("data: ok\n\n");
    const timer = setTimeout(() => res.end(), 2000);
    req.on("close", () => clearTimeout(timer));
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
}

function listen(server: Server, host: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Unexpected server address"));
        return;
      }
      resolve(`http://${host}:${addr.port}`);
    });
  });
}

export async function startBugLab(ports?: {
  buggy: number;
  fixed: number;
}): Promise<BugLabServers> {
  const buggyServer = createServer(
    (req, res) => void handleRequest("buggy", req, res),
  );
  const fixedServer = createServer(
    (req, res) => void handleRequest("fixed", req, res),
  );
  const buggyUrl = await listen(buggyServer, "127.0.0.1", ports?.buggy ?? 0);
  const fixedUrl = await listen(fixedServer, "127.0.0.1", ports?.fixed ?? 0);

  return {
    buggyUrl,
    fixedUrl,
    close: async () => {
      await Promise.all([
        new Promise<void>((resolve) => buggyServer.close(() => resolve())),
        new Promise<void>((resolve) => fixedServer.close(() => resolve())),
      ]);
    },
  };
}

const isEntry =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  const lab = await startBugLab({ buggy: 4050, fixed: 4051 });
  console.log(
    `ReproBox Bug Lab running:\n  Buggy: ${lab.buggyUrl}\n  Fixed: ${lab.fixedUrl}`,
  );
  const shutdown = () => {
    void lab.close().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
