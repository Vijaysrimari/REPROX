import { createServer, type Server } from "node:http";

function htmlPage(variant: "buggy" | "fixed"): string {
  const initialState = JSON.stringify({
    article: {
      slug: "deterministic-replay",
      title: "Deterministic Replay Notes",
      author: "field-eng",
    },
  });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Conduit Mini (${variant})</title>
  <script id="__INITIAL_STATE__" type="application/json">${initialState}</script>
</head>
<body>
  <main style="font-family: system-ui; max-width: 640px; margin: 2rem auto;">
    <h1>Deterministic Replay Notes</h1>
    <p>Article slug: deterministic-replay</p>
    <comment-box></comment-box>
    <ul id="comments"></ul>
  </main>
  <script>
    const variant = ${JSON.stringify(variant)};
    class CommentBox extends HTMLElement {
      constructor() {
        super();
        const shadow = this.attachShadow({ mode: 'open' });
        shadow.innerHTML = \`
          <label>Comment <input id="comment-input" placeholder="Write a comment..." /></label>
          <button data-testid="post-comment">Post comment</button>
        \`;
        const input = shadow.querySelector('#comment-input');
        const btn = shadow.querySelector('[data-testid="post-comment"]');
        btn.addEventListener('click', () => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', '/api/articles/deterministic-replay/comments');
          xhr.setRequestHeader('Content-Type', 'application/json');
          xhr.addEventListener('loadend', () => {
            const payload = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 400 && variant === 'buggy') {
              const el = document.createElement('li');
              el.textContent = payload.comment.body;
              document.querySelector('#comments').appendChild(el);
              return;
            }
            if (xhr.status >= 400) {
              const el = document.createElement('li');
              el.setAttribute('role', 'status');
              el.textContent = 'Comment rejected: ' + (payload.error || 'error');
              document.querySelector('#comments').appendChild(el);
              return;
            }
            const el = document.createElement('li');
            el.textContent = payload.comment.body;
            document.querySelector('#comments').appendChild(el);
          });
          xhr.send(JSON.stringify({ comment: { body: input.value }, sentAt: new Date().toISOString() }));
        });
      }
    }
    customElements.define('comment-box', CommentBox);
  </script>
</body>
</html>`;
}

export async function startConduitMini(): Promise<{
  close: () => Promise<void>;
  buggyUrl: string;
  fixedUrl: string;
}> {
  const servers: Server[] = [];
  const ports = [4010, 4011] as const;
  const variants = ["buggy", "fixed"] as const;

  for (const [idx, variant] of variants.entries()) {
    const server = createServer((req, res) => {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(htmlPage(variant));
        return;
      }
      if (
        req.method === "POST" &&
        req.url === "/api/articles/deterministic-replay/comments"
      ) {
        let raw = "";
        req.on("data", (chunk) => {
          raw += String(chunk);
        });
        req.on("end", () => {
          const parsed = JSON.parse(raw || "{}") as {
            comment?: { body?: string };
          };
          const body = parsed.comment?.body ?? "";
          res.setHeader("Content-Type", "application/json");
          if (body.includes("TRIGGER_500")) {
            res.writeHead(500);
            res.end(JSON.stringify({ error: "CommentStorageUnavailable" }));
            return;
          }
          res.writeHead(200);
          res.end(JSON.stringify({ comment: { id: 1, body } }));
        });
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    await new Promise<void>((resolveListen) => {
      server.listen(ports[idx], "127.0.0.1", () => resolveListen());
    });
    servers.push(server);
  }

  return {
    buggyUrl: "http://127.0.0.1:4010/",
    fixedUrl: "http://127.0.0.1:4011/",
    close: async () => {
      await Promise.all(
        servers.map(
          (s) =>
            new Promise<void>((resolveClose) => {
              s.close(() => resolveClose());
            }),
        ),
      );
    },
  };
}
