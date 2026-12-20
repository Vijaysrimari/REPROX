import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface LookupRecord {
  address: string;
  family: number;
}

export interface GuardOptions {
  allowPrivateTargets?: boolean;
  lookup?: (hostname: string) => Promise<LookupRecord[]>;
}

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "169.254.169.254",
  "100.100.100.200",
  "fd00:ec2::254",
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function inCidr4(ipInt: number, base: string, prefix: number): boolean {
  const baseInt = ipv4ToInt(base)!;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function expandIpv6(raw: string): number[] | null {
  const ip = raw.split("%")[0].toLowerCase();
  const halves = ip.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = ipv4ToInt(tok);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[\da-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseSide(halves[0]);
    return groups && groups.length === 8 ? groups : null;
  }
  const left = parseSide(halves[0]);
  const right = parseSide(halves[1]);
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isMetadataIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (METADATA_HOSTS.has(lower)) return true;
  const groups = expandIpv6(lower);
  if (!groups) return false;
  // ::ffff:169.254.169.254
  const isV4Mapped =
    groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (isV4Mapped) {
    const v4 = ((groups[6] << 16) | groups[7]) >>> 0;
    return v4 === ipv4ToInt("169.254.169.254");
  }
  return false;
}

function isBlockedIpv4Int(v4: number): boolean {
  return (
    inCidr4(v4, "0.0.0.0", 8) ||
    inCidr4(v4, "10.0.0.0", 8) ||
    inCidr4(v4, "100.64.0.0", 10) ||
    inCidr4(v4, "127.0.0.0", 8) ||
    inCidr4(v4, "169.254.0.0", 16) ||
    inCidr4(v4, "172.16.0.0", 12) ||
    inCidr4(v4, "192.0.0.0", 24) ||
    inCidr4(v4, "192.168.0.0", 16) ||
    inCidr4(v4, "198.18.0.0", 15) ||
    inCidr4(v4, "224.0.0.0", 4) ||
    inCidr4(v4, "240.0.0.0", 4)
  );
}

export function isBlockedIp(raw: string): boolean {
  const ip = raw
    .replace(/^\[|\]$/g, "")
    .split("%")[0]
    .toLowerCase();
  const family = isIP(ip);
  if (family === 4) {
    const v4 = ipv4ToInt(ip);
    return v4 === null ? true : isBlockedIpv4Int(v4);
  }
  if (family === 6) {
    const groups = expandIpv6(ip);
    if (!groups) return true;
    const allZeroExceptLast = groups.slice(0, 7).every((g) => g === 0);
    // :: or ::1
    if (allZeroExceptLast && (groups[7] === 0 || groups[7] === 1)) return true;
    // ::ffff:0:0/96 IPv4-mapped or ::/96 IPv4-compatible
    const isMapped =
      groups.slice(0, 5).every((g) => g === 0) &&
      (groups[5] === 0xffff || groups[5] === 0);
    if (isMapped) {
      const v4 = ((groups[6] << 16) | groups[7]) >>> 0;
      return isBlockedIpv4Int(v4);
    }
    // NAT64 64:ff9b::/96
    if (
      groups[0] === 0x0064 &&
      groups[1] === 0xff9b &&
      groups.slice(2, 6).every((g) => g === 0)
    ) {
      const v4 = ((groups[6] << 16) | groups[7]) >>> 0;
      return isBlockedIpv4Int(v4);
    }
    // 6to4 2002::/16
    if (groups[0] === 0x2002) {
      const v4 = ((groups[1] << 16) | groups[2]) >>> 0;
      if (isBlockedIpv4Int(v4)) return true;
    }
    // ULA fc00::/7
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // Link-local fe80::/10
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    // Multicast ff00::/8
    if ((groups[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

export async function assertSafeUrl(
  rawUrl: string,
  options: GuardOptions = {},
): Promise<void> {
  const allowPrivate =
    options.allowPrivateTargets ?? process.env.ALLOW_PRIVATE_TARGETS === "true";

  const url = new URL(rawUrl);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`Blocked non-HTTP protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new Error("Blocked URL with embedded credentials");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) throw new Error("Blocked empty hostname");

  if (METADATA_HOSTS.has(hostname) || isMetadataIp(hostname)) {
    throw new Error(`Blocked cloud metadata host: ${hostname}`);
  }

  if (
    !allowPrivate &&
    (hostname === "localhost" || hostname.endsWith(".localhost"))
  ) {
    throw new Error(`Blocked loopback host: ${hostname}`);
  }

  if (isIP(hostname)) {
    if (isMetadataIp(hostname)) {
      throw new Error(`Blocked cloud metadata IP: ${hostname}`);
    }
    if (!allowPrivate && isBlockedIp(hostname)) {
      throw new Error(`Blocked private/reserved IP: ${hostname}`);
    }
    return;
  }

  const resolve =
    options.lookup ??
    (async (h: string) =>
      dnsLookup(h, { all: true, verbatim: true }) as Promise<LookupRecord[]>);

  const records = await resolve(hostname);
  if (!records.length) {
    throw new Error(`Hostname resolved no addresses: ${hostname}`);
  }

  for (const record of records) {
    if (isMetadataIp(record.address)) {
      throw new Error(
        `Blocked cloud metadata DNS resolution: ${record.address}`,
      );
    }
    if (!allowPrivate && isBlockedIp(record.address)) {
      throw new Error(
        `Blocked private/reserved DNS resolution (${record.address}) for ${hostname}`,
      );
    }
  }
}
