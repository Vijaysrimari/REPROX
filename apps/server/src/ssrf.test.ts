import { describe, expect, test } from "vitest";
import { assertSafeUrl, isBlockedIp } from "./ssrf.js";

describe("SSRF guard", () => {
  test.each([
    ["127.0.0.1", true],
    ["127.255.255.254", true],
    ["10.0.0.1", true],
    ["10.255.1.2", true],
    ["172.16.0.1", true],
    ["172.31.255.254", true],
    ["192.168.1.1", true],
    ["169.254.169.254", true],
    ["169.254.0.1", true],
    ["100.64.0.1", true],
    ["100.127.255.254", true],
    ["0.0.0.0", true],
    ["224.0.0.1", true],
    ["::1", true],
    ["::", true],
    ["fe80::1", true],
    ["fc00::1", true],
    ["fd00:ec2::254", true],
    ["::ffff:127.0.0.1", true],
    ["::ffff:7f00:1", true],
    ["::ffff:10.0.0.1", true],
    ["::ffff:169.254.169.254", true],
    ["::ffff:a9fe:a9fe", true],
    ["93.184.216.34", false],
    ["1.1.1.1", false],
    ["172.15.255.255", false],
    ["172.32.0.1", false],
    ["100.63.255.255", false],
    ["100.128.0.1", false],
    ["2606:2800:220:1:248:1893:25c8:1946", false],
  ])("isBlockedIp(%s) === %s", (ip, blocked) => {
    expect(isBlockedIp(ip)).toBe(blocked);
  });

  test("blocks non-http protocols, credentials, metadata hosts, and private DNS resolutions", async () => {
    const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
    const rebindDns = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ];

    await expect(
      assertSafeUrl("https://example.com/path", {
        allowPrivateTargets: false,
        lookup: publicDns,
      }),
    ).resolves.toBeUndefined();

    for (const bad of [
      "file:///etc/passwd",
      "ftp://example.com/a",
      "javascript:alert(1)",
      "https://user:pass@example.com/",
      "http://127.0.0.1:4000/",
      "http://localhost:8787/",
      "http://sub.localhost/",
      "http://[::1]:4000/",
      "http://[::ffff:127.0.0.1]/",
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://10.0.0.5/admin",
      "http://172.16.5.4/",
      "http://192.168.0.1/",
      "http://100.64.0.1/",
    ]) {
      await expect(
        assertSafeUrl(bad, {
          allowPrivateTargets: false,
          lookup: publicDns,
        }),
        bad,
      ).rejects.toThrow();
    }

    await expect(
      assertSafeUrl("https://rebind.example.test/", {
        allowPrivateTargets: false,
        lookup: rebindDns,
      }),
    ).rejects.toThrow(/Blocked/i);
  });

  test("ALLOW_PRIVATE_TARGETS allows loopback/private but still blocks metadata and non-http", async () => {
    const localDns = async () => [{ address: "127.0.0.1", family: 4 }];
    await expect(
      assertSafeUrl("http://127.0.0.1:4000/", {
        allowPrivateTargets: true,
        lookup: localDns,
      }),
    ).resolves.toBeUndefined();

    await expect(
      assertSafeUrl("http://169.254.169.254/latest/meta-data/", {
        allowPrivateTargets: true,
        lookup: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    ).rejects.toThrow(/metadata/i);

    await expect(
      assertSafeUrl("http://metadata.google.internal/", {
        allowPrivateTargets: true,
        lookup: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    ).rejects.toThrow(/metadata/i);
  });
});
