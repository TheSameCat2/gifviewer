/**
 * Validate the configured LM Studio base URL before any request is made.
 *
 * The gallery is often reachable beyond the host that runs LM Studio, and the
 * endpoint is editable from the dashboard. Requests are therefore limited to
 * an http(s) origin (an optional `/v1` suffix is accepted and stripped), and
 * link-local / cloud-metadata addresses are refused. Redirects are not followed
 * off that origin. Loopback, LAN, and Tailscale addresses stay allowed because
 * that is where a local vision model actually runs.
 */
import dns from "dns/promises";
import net from "net";

const BLOCKED_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
]);

export class EndpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EndpointError";
  }
}

/** True for cloud-metadata and link-local addresses. LAN and loopback are allowed. */
function isBlockedAddress(host: string): boolean {
  let ip = host.toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (net.isIP(mapped) === 4) return isBlockedAddress(mapped);
  }

  const kind = net.isIP(ip);
  if (kind === 4) {
    if (!isCanonicalIpv4(ip)) return true;
    const [a, b] = ip.split(".").map(Number);
    // 0.0.0.0/8 and limited broadcast. 169.254.0.0/16 is link-local and
    // includes the cloud instance metadata address.
    if (a === 0 || a === 255) return true;
    if (a === 169 && b === 254) return true;
    // Alibaba metadata sits inside the CGNAT range used by Tailscale, so only
    // this single address is refused.
    if (ip === "100.100.100.200") return true;
    return false;
  }
  if (kind === 6) {
    if (ip === "::" || ip.startsWith("fe80:")) return true;
    if (ip === "fd00:ec2::254") return true;
    return false;
  }
  return false;
}

function isCanonicalIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith("0")) return false;
    const value = Number(part);
    return value >= 0 && value <= 255;
  });
}

const SAFE_PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/;

/**
 * API root path for a base URL: the origin-relative prefix with a trailing
 * `/v1` removed. Accepts `/`, `/v1`, prefixed roots such as Fireworks'
 * `/inference/v1`, and the normalized form `/inference` those save as.
 * Returns null for any path with unsafe segments.
 */
function apiRootPath(pathname: string): string | null {
  if (pathname === "" || pathname === "/") return "";
  let prefix = pathname.replace(/\/+$/, "");
  if (prefix === "") return "";
  if (prefix.endsWith("/v1")) prefix = prefix.slice(0, -"/v1".length);
  if (prefix === "") return "";
  const segments = prefix.split("/").slice(1);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "." || segment === ".." || !SAFE_PATH_SEGMENT.test(segment)
    )
  ) {
    return null;
  }
  return prefix;
}

/**
 * Accept `http://host:1234`, `http://host:1234/v1`, and prefixed roots such as
 * `https://api.fireworks.ai/inference/v1`. Reject other schemes, credentials,
 * query strings, and paths with unsafe segments so a saved URL cannot aim
 * requests at an arbitrary internal path.
 */
export function assertEndpointUrl(baseUrl: string): URL {
  const trimmed = baseUrl.trim();
  if (!trimmed) throw new EndpointError("LM Studio base URL is not set");

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new EndpointError("LM Studio base URL is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new EndpointError("LM Studio base URL must use http or https");
  }
  if (url.username || url.password) {
    throw new EndpointError("LM Studio base URL must not include credentials");
  }
  if (url.search) {
    throw new EndpointError("LM Studio base URL must not include a query string");
  }
  if (apiRootPath(url.pathname) === null) {
    throw new EndpointError(
      "LM Studio base URL path contains unsafe segments"
    );
  }

  const host = url.hostname.toLowerCase();
  if (!host) throw new EndpointError("LM Studio base URL is missing a host");
  if (/^\d+$/.test(host)) {
    throw new EndpointError(
      "LM Studio base URL must use a hostname or a dotted IP address"
    );
  }
  if (BLOCKED_HOSTS.has(host) || isBlockedAddress(host)) {
    throw new EndpointError("LM Studio base URL points at a blocked address");
  }
  return url;
}

/** Origin and path prefix of a valid endpoint, with a trailing `/v1` removed. */
export function normalizeApiRoot(baseUrl: string): string {
  const url = assertEndpointUrl(baseUrl);
  const prefix = apiRootPath(url.pathname) ?? "";
  return `${url.origin}${prefix}`;
}

/** Refuse hosts that resolve only to a blocked address. IP literals are checked as-is. */
export async function assertResolvedHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTS.has(host) || isBlockedAddress(host)) {
    throw new EndpointError("LM Studio base URL points at a blocked address");
  }
  if (/^\d+$/.test(host)) {
    throw new EndpointError(
      "LM Studio base URL must use a hostname or a dotted IP address"
    );
  }
  if (net.isIP(host)) return;

  let records: { address: string }[];
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new EndpointError(`Could not resolve LM Studio host "${host}"`);
  }
  if (records.length === 0) {
    throw new EndpointError(`Could not resolve LM Studio host "${host}"`);
  }
  for (const record of records) {
    if (isBlockedAddress(record.address)) {
      throw new EndpointError(
        `LM Studio host "${host}" resolves to a blocked address`
      );
    }
  }
}
