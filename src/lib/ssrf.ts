/**
 * SSRF protection for user supplied URLs: only public unicast addresses, DNS results are pinned
 * for the actual connection (no rebinding), redirects are followed manually and re-validated.
 */
import dns from "node:dns/promises";
import net from "node:net";

const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
  ["255.255.255.255", 32],
];
const BLOCKED_V6: [string, number][] = [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
];

const blockList = new net.BlockList();
for (const [a, p] of BLOCKED_V4) blockList.addSubnet(a, p, "ipv4");
for (const [a, p] of BLOCKED_V6) blockList.addSubnet(a, p, "ipv6");

export function isPublicIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 0) return false;
  if (v === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped / compatible addresses: check the embedded IPv4 address.
    // (Not part of the BlockList: Node applies ::ffff:0:0/96 rules to plain IPv4 lookups too.)
    const m = /^::(ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (m) return isPublicIp(m[2]);
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
    if (hex) {
      const a = parseInt(hex[1], 16);
      const b = parseInt(hex[2], 16);
      return isPublicIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`);
    }
    return !blockList.check(ip, "ipv6");
  }
  return !blockList.check(ip, "ipv4");
}

export class SsrfError extends Error {}

export interface ValidatedTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

const ALLOWED_PORTS = new Set(["", "443"]);

export async function validateUrl(raw: string | URL, opts: { allowHttp?: boolean } = {}): Promise<ValidatedTarget> {
  let url: URL;
  try {
    url = typeof raw === "string" ? new URL(raw) : raw;
  } catch {
    throw new SsrfError("Ungültiger Link.");
  }
  if (url.protocol !== "https:" && !(opts.allowHttp && url.protocol === "http:")) throw new SsrfError("Nur HTTPS-Links sind erlaubt.");
  if (url.username || url.password) throw new SsrfError("Links mit Zugangsdaten sind nicht erlaubt.");
  if (!ALLOWED_PORTS.has(url.port) && !(opts.allowHttp && url.port === "80")) throw new SsrfError("Nur Standard-Ports sind erlaubt.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SsrfError("Interne Adressen sind nicht erlaubt.");
  }
  let addrs: { address: string; family: number }[];
  if (net.isIP(host)) addrs = [{ address: host, family: net.isIP(host) }];
  else {
    try {
      addrs = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw new SsrfError("Der Server konnte nicht gefunden werden.");
    }
  }
  if (!addrs.length) throw new SsrfError("Der Server konnte nicht gefunden werden.");
  // Every resolved address must be public, otherwise a rebinding attack could pick a private one.
  for (const a of addrs) if (!isPublicIp(a.address)) throw new SsrfError("Interne oder reservierte Adressen sind nicht erlaubt.");
  const first = addrs[0];
  return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}
