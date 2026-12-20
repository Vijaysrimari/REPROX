import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ReproBundle } from "@reprobox/shared";
import { buildApp, MAX_BODY_BYTES, parseJsonBounded } from "./app.js";

const checkoutBundle = ReproBundle.parse(
  JSON.parse(
    readFileSync(
      new URL("../../../fixtures/golden/checkout.repro", import.meta.url),
      "utf8",
    ),
  ),
);
const secretsFixture = JSON.parse(
  readFileSync(
    new URL("../../../fixtures/secrets.json", import.meta.url),
    "utf8",
  ),
) as { sample: { console: string[] } };

const tempDirs: string[] = [];
const appsToClose: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  while (appsToClose.length) {
    await appsToClose.pop()!();
  }
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupTestApp(opts?: {
  allowPrivateTargets?: boolean;
  minFreeRamMb?: number;
  uploadLimit?: number;
}) {
  const dir = await mkdtemp(join(tmpdir(), "reprobox-srv-"));
  tempDirs.push(dir);
  const { app } = await buildApp({
    dataDir: dir,
    logger: false,
    allowPrivateTargets: opts?.allowPrivateTargets ?? false,
    minFreeRamMb: opts?.minFreeRamMb ?? 1,
    enqueueBaseline: false,
    uploadLimit: opts?.uploadLimit,
  });
  appsToClose.push(() => app.close());
  return { app, dir };
}

describe("server security, fuzzing, and lifecycle", () => {
  test("distinguishes provider errors, retries transient failures, and caches only validated answers", async () => {
    const { app } = await setupTestApp();
    const upload = await app.inject({
      method: "POST",
      url: "/api/bundles",
      payload: checkoutBundle,
    });
    const { id, deleteToken } = upload.json();
    const request = () =>
      app.inject({
        method: "POST",
        url: `/api/bundles/${id}/summary`,
        headers: { "x-delete-token": deleteToken },
      });
    const provider = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", provider);
    vi.stubEnv("GEMINI_API_KEY", "local-test-credential");
    vi.stubEnv("GEMINI_MODEL", "");
    for (const [status, reason] of [
      [429, "quota"],
      [404, "model"],
      [403, "access"],
      [400, "request"],
    ] as const) {
      provider.mockResolvedValueOnce(
        Response.json(
          { error: { message: "private-provider-detail" } },
          { status },
        ),
      );
      const res = await request();
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        cached: false,
        summary: null,
        reason,
      });
      expect(res.body).not.toContain("private-provider-detail");
      expect(res.body).not.toContain("local-test-credential");
    }
    provider.mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"));
    expect((await request()).json().reason).toBe("timeout");
    provider.mockResolvedValueOnce(
      Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }),
    );
    expect((await request()).json().reason).toBe("invalid");
    const answer = {
      rootCauseHypothesis: "Missing value",
      evidence: ["HTTP 500"],
      suggestedChecks: ["Inspect JSON"],
      fixStrategy: "Check status",
      verification: ["Try both coupons"],
    };
    provider
      .mockResolvedValueOnce(Response.json({ error: {} }, { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          candidates: [
            { content: { parts: [{ text: JSON.stringify(answer) }] } },
          ],
        }),
      );
    expect((await request()).json()).toMatchObject({
      cached: false,
      summary: answer,
    });
    expect((await request()).json()).toMatchObject({
      cached: true,
      summary: answer,
    });
    expect(provider).toHaveBeenCalledTimes(8);
  });

  test("healthz responds and depth parser rejects deeply nested JSON", async () => {
    expect(() =>
      parseJsonBounded('{"a":'.repeat(80) + "1" + "}".repeat(80)),
    ).toThrow(/depth/i);
    const { app } = await setupTestApp();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  test("rejects malformed, extra-key, oversize, and secret-leaking bundles cleanly", async () => {
    const { app } = await setupTestApp();

    const badJson = await app.inject({
      method: "POST",
      url: "/api/bundles",
      headers: { "content-type": "application/json" },
      payload: "{not valid json",
    });
    expect(badJson.statusCode).toBe(400);

    const deepJson = await app.inject({
      method: "POST",
      url: "/api/bundles",
      headers: { "content-type": "application/json" },
      payload: '{"a":'.repeat(70) + "1" + "}".repeat(70),
    });
    expect(deepJson.statusCode).toBe(400);

    const extraKey = await app.inject({
      method: "POST",
      url: "/api/bundles",
      payload: { ...checkoutBundle, unexpectedField: true },
    });
    expect(extraKey.statusCode).toBe(400);

    const oversized = await app.inject({
      method: "POST",
      url: "/api/bundles",
      headers: { "content-type": "application/json" },
      payload: "x".repeat(MAX_BODY_BYTES + 16),
    });
    expect(oversized.statusCode).toBe(413);

    for (const badSecret of [
      secretsFixture.sample.console[5], // provider key (AKIA...)
      secretsFixture.sample.console[11], // unmarked JWT
      secretsFixture.sample.console[12], // Luhn card
    ]) {
      const leaked = {
        ...checkoutBundle,
        initialState: {
          ...checkoutBundle.initialState,
          localStorage: { rawKey: badSecret },
        },
      };
      const auditRes = await app.inject({
        method: "POST",
        url: "/api/bundles",
        payload: leaked,
      });
      expect(auditRes.statusCode).toBe(422);
      expect(auditRes.json().error).toMatch(/privacy audit/i);
    }
  });

  test("upload, metadata, share token, delete token, SSRF guard, and spec zip work cleanly", async () => {
    const { app } = await setupTestApp({ allowPrivateTargets: false });

    const upload = await app.inject({
      method: "POST",
      url: "/api/bundles",
      payload: checkoutBundle,
    });
    expect(upload.statusCode).toBe(201);
    const created = upload.json() as {
      id: string;
      shareToken: string;
      deleteToken: string;
      dashboardUrl: string;
    };
    expect(created.id).toMatch(/^bnd_/);
    expect(created.shareToken.length).toBeGreaterThanOrEqual(20);

    const detail = await app.inject({
      method: "GET",
      url: `/api/bundles/${created.id}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().redactionCount).toBe(
      checkoutBundle.meta.redactionCount,
    );

    const shared = await app.inject({
      method: "GET",
      url: `/api/share/${created.shareToken}`,
    });
    expect(shared.statusCode).toBe(200);
    expect(shared.json().readOnly).toBe(true);

    expect((await app.inject({ url: "/api/bundles" })).json()).toEqual([]);
    const recent = await app.inject({
      url: "/api/bundles",
      headers: { "x-reprobox-recent": created.id },
    });
    expect(recent.json().map((item: { id: string }) => item.id)).toEqual([
      created.id,
    ]);
    for (const action of ["runs", "prune", "summary"]) {
      const response = await app.inject({
        method: "POST",
        url: `/api/bundles/${created.id}/${action}`,
        headers: { "x-delete-token": created.shareToken },
        payload: action === "runs" ? { mode: "reproduce" } : {},
      });
      expect(response.statusCode).toBe(403);
    }

    const ssrfVerify = await app.inject({
      method: "POST",
      url: `/api/bundles/${created.id}/runs`,
      headers: { "x-delete-token": created.deleteToken },
      payload: {
        mode: "verify-stubbed",
        targetUrl: "http://127.0.0.1:4001",
      },
    });
    expect(ssrfVerify.statusCode).toBe(403);
    expect(ssrfVerify.json().error).toMatch(/Blocked/i);

    const specZip = await app.inject({
      method: "GET",
      url: `/api/bundles/${created.id}/spec`,
    });
    expect(specZip.statusCode).toBe(200);
    expect(specZip.headers["content-type"]).toBe("application/zip");
    expect(specZip.rawPayload.subarray(0, 2).toString("utf8")).toBe("PK");

    const badDelete = await app.inject({
      method: "DELETE",
      url: `/api/bundles/${created.id}`,
      headers: { "x-delete-token": "wrong-token" },
    });
    expect(badDelete.statusCode).toBe(403);

    const goodDelete = await app.inject({
      method: "DELETE",
      url: `/api/bundles/${created.id}`,
      headers: { "x-delete-token": created.deleteToken },
    });
    expect(goodDelete.statusCode).toBe(200);

    const afterDelete = await app.inject({
      method: "GET",
      url: `/api/bundles/${created.id}`,
    });
    expect(afterDelete.statusCode).toBe(404);
  });

  test("enforces memory guard, verify baseline guard, and upload rate limit", async () => {
    const { app: lowMemApp } = await setupTestApp({ minFreeRamMb: 9_999_999 });
    const ramBlocked = await lowMemApp.inject({
      method: "POST",
      url: "/api/bundles",
      payload: checkoutBundle,
    });
    expect(ramBlocked.statusCode).toBe(503);

    const { app } = await setupTestApp({
      allowPrivateTargets: true,
      uploadLimit: 2,
    });
    const first = await app.inject({
      method: "POST",
      url: "/api/bundles",
      payload: checkoutBundle,
    });
    expect(first.statusCode).toBe(201);
    const { id, deleteToken } = first.json() as {
      id: string;
      deleteToken: string;
    };

    const missingBaseline = await app.inject({
      method: "POST",
      url: `/api/bundles/${id}/runs`,
      headers: { "x-delete-token": deleteToken },
      payload: {
        mode: "verify-stubbed",
        targetUrl: "http://127.0.0.1:4001",
      },
    });
    expect(missingBaseline.statusCode).toBe(400);
    expect(missingBaseline.json().error).toMatch(/baseline/i);

    const second = await app.inject({
      method: "POST",
      url: "/api/bundles",
      payload: checkoutBundle,
    });
    expect(second.statusCode).toBe(201);

    const third = await app.inject({
      method: "POST",
      url: "/api/bundles",
      payload: checkoutBundle,
    });
    expect(third.statusCode).toBe(429);
  });

  test.each([
    [undefined, "http://localhost:8787"],
    ["https://reprobox.example.com/", "https://reprobox.example.com"],
  ])(
    "builds upload links with PUBLIC_URL set to %s",
    async (configuredUrl, origin) => {
      vi.stubEnv("PUBLIC_URL", configuredUrl);
      const { app } = await setupTestApp();
      const response = await app.inject({
        method: "POST",
        url: "/api/bundles",
        payload: checkoutBundle,
      });
      expect(response.statusCode).toBe(201);
      const { id, shareToken, dashboardUrl, shareUrl } = response.json();
      expect(dashboardUrl).toBe(`${origin}/b/${id}`);
      expect(new URL(shareUrl).origin).toBe(origin);
      expect(new URL(shareUrl).pathname === `/s/${shareToken}`).toBe(true);
    },
  );

  test("serves extension zip preconfigured with publicUrl and allows extension CORS headers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "reprobox-ext-zip-"));
    tempDirs.push(dir);
    const seedZip = join(dir, "seed.zip");
    await writeFile(
      seedZip,
      zipSync({
        "manifest.json": strToU8('{"manifest_version":3,"name":"ReproBox"}'),
        "defaults.json": strToU8('{"server":"http://localhost:8787"}'),
      }),
    );

    const { app } = await buildApp({
      dataDir: dir,
      publicUrl: "https://reprobox.example.com/nested",
      extensionZipPath: seedZip,
      logger: false,
      minFreeRamMb: 1,
      enqueueBaseline: false,
    });
    appsToClose.push(() => app.close());

    const download = await app.inject({
      method: "GET",
      url: "/api/extension.zip",
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-type"]).toBe("application/zip");
    const files = unzipSync(new Uint8Array(download.rawPayload));
    expect(
      JSON.parse(Buffer.from(files["defaults.json"]).toString("utf8")),
    ).toEqual({
      server: "https://reprobox.example.com",
    });

    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/api/bundles/bnd_123/runs",
      headers: {
        origin: "chrome-extension://abcdefghijklmnop",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, x-delete-token",
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(
      "chrome-extension://abcdefghijklmnop",
    );
  });
});
