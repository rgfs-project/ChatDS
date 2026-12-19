import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from '../errors.js';

export type AddressClass = 'loopback' | 'private' | 'linklocal' | 'metadata' | 'blocked' | 'public';

export interface UrlPolicy {
  allowPrivate: boolean;
  allowlist: string[];
}

export interface ResolvedEndpoint {
  url: URL;
  address: string;
  family: 4 | 6;
}

export type Resolver = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family: number }>>;

const defaultResolver: Resolver = async (hostname, options) =>
  dns.lookup(hostname, options) as Promise<Array<{ address: string; family: number }>>;

export function endpointNotAllowed(message: string): AppError {
  return new AppError('ENDPOINT_NOT_ALLOWED', message);
}

function ipv4Bytes(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    bytes.push(value);
  }
  return bytes;
}

function classifyIPv4(bytes: number[]): AddressClass {
  const [a = 0, b = 0] = bytes;
  if (a === 0) return 'blocked';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'linklocal';
  if (a === 10) return 'private';
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'private';
  if (a === 192 && b === 0 && bytes[2] === 0) return 'blocked';
  if (a === 192 && b === 0 && bytes[2] === 2) return 'blocked';
  if (a === 198 && (b === 18 || b === 19)) return 'blocked';
  if (a === 198 && b === 51 && bytes[2] === 100) return 'blocked';
  if (a === 203 && b === 0 && bytes[2] === 113) return 'blocked';
  if (a === 192 && b === 88 && bytes[2] === 99) return 'blocked';
  if (a >= 224) return 'blocked';
  return 'public';
}

function parseIPv6(raw: string): Uint8Array | null {
  let ip = raw.toLowerCase();
  if (!ip.includes(':')) return null;
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  if (ip.includes('%')) ip = ip.split('%')[0] as string;

  let tail: number[] = [];
  const lastColon = ip.lastIndexOf(':');
  const maybeV4 = ip.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    const v4 = ipv4Bytes(maybeV4);
    if (!v4) return null;
    tail = [
      ((v4[0] as number) << 8) | (v4[1] as number),
      ((v4[2] as number) << 8) | (v4[3] as number),
    ];
    ip = ip.slice(0, lastColon + 1) + '0:0';
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];

  const groups: number[] = [];
  const parseGroups = (source: string[]): number[] | null => {
    const out: number[] = [];
    for (const group of source) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(Number.parseInt(group, 16));
    }
    return out;
  };
  const leftGroups = parseGroups(left);
  const rightGroups = parseGroups(right);
  if (!leftGroups || !rightGroups) return null;

  if (halves.length === 1) {
    if (leftGroups.length !== 8) return null;
    groups.push(...leftGroups);
  } else {
    const fill = 8 - leftGroups.length - rightGroups.length;
    if (fill < 0) return null;
    groups.push(...leftGroups, ...new Array<number>(fill).fill(0), ...rightGroups);
  }
  if (tail.length > 0) groups.splice(6, 2, ...tail);
  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    bytes[index * 2] = (group >> 8) & 0xff;
    bytes[index * 2 + 1] = group & 0xff;
  });
  return bytes;
}

function embeddedIPv4(bytes: Uint8Array): number[] | null {
  const prefixMapped =
    bytes.slice(0, 10).every((value) => value === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  const prefixCompat = bytes.slice(0, 12).every((value) => value === 0);
  if (!prefixMapped && !prefixCompat) return null;
  return [bytes[12] as number, bytes[13] as number, bytes[14] as number, bytes[15] as number];
}

function classifyIPv6(bytes: Uint8Array): AddressClass {
  if (bytes.every((value) => value === 0)) return 'blocked';
  const isLoopback = bytes.slice(0, 15).every((value) => value === 0) && bytes[15] === 1;
  if (isLoopback) return 'loopback';
  const mapped = embeddedIPv4(bytes);
  if (mapped) return classifyIPv4(mapped);
  // Cloud metadata endpoint (AWS IMDSv2 over IPv6).
  if (bytes[0] === 0xfd && bytes[1] === 0x00 && bytes[2] === 0x0e && bytes[3] === 0xc2) {
    if (bytes.slice(4, 14).every((value) => value === 0) && bytes[15] === 0x54) return 'metadata';
  }
  if ((bytes[0] as number) === 0xfe && ((bytes[1] as number) & 0xc0) === 0x80) return 'linklocal';
  if (((bytes[0] as number) & 0xfe) === 0xfc) return 'private';
  if ((bytes[0] as number) === 0xff) return 'blocked';
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) {
    return 'blocked';
  }
  if (
    bytes.slice(0, 12).every((value) => value === 0) &&
    bytes[12] === 0xff &&
    bytes[13] === 0xff
  ) {
    return 'blocked';
  }
  return 'public';
}

export function classifyAddress(address: string): AddressClass {
  const v4 = ipv4Bytes(address);
  if (v4) return classifyIPv4(v4);
  const v6 = parseIPv6(address);
  if (v6) return classifyIPv6(v6);
  return 'blocked';
}

function assertAddressAllowed(address: string, policy: UrlPolicy): void {
  const classification = classifyAddress(address);
  if (classification === 'public') return;
  if (
    classification === 'blocked' ||
    classification === 'linklocal' ||
    classification === 'metadata'
  ) {
    throw endpointNotAllowed('Provider address is not allowed');
  }
  if (!policy.allowPrivate) {
    throw endpointNotAllowed('Private provider addresses are disabled');
  }
}

function hostAllowedByAllowlist(hostname: string, port: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true;
  const host = hostname.toLowerCase();
  const withPort = `${host}:${port}`;
  return allowlist.some((entry) => {
    const candidate = entry.toLowerCase();
    if (candidate === host || candidate === withPort) return true;
    if (candidate.startsWith('*.')) {
      const suffix = candidate.slice(1);
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return false;
  });
}

/**
 * Validates a provider URL and resolves it to one concrete, checked address.
 *
 * The returned address is pinned into the socket lookup at request time, so a
 * DNS answer cannot change between validation and connection (DNS rebinding).
 * Every resolved address is checked; a single blocked answer rejects the host.
 */
export async function resolveEndpoint(
  rawUrl: string,
  policy: UrlPolicy,
  resolver: Resolver = defaultResolver,
): Promise<ResolvedEndpoint> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw endpointNotAllowed('Provider URL is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw endpointNotAllowed('Provider URL must use http or https');
  }
  if (url.username || url.password) {
    throw endpointNotAllowed('Provider URL must not contain credentials');
  }
  if (url.hash) throw endpointNotAllowed('Provider URL must not contain a fragment');
  if (!url.hostname) throw endpointNotAllowed('Provider URL must include a host');

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (!hostAllowedByAllowlist(hostname, port, policy.allowlist)) {
    throw endpointNotAllowed('Provider host is not in the allowlist');
  }

  let candidates: Array<{ address: string; family: number }>;
  if (net.isIP(hostname)) {
    candidates = [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }];
  } else {
    try {
      candidates = await resolver(hostname, { all: true, verbatim: true });
    } catch {
      throw new AppError('PROVIDER_UNAVAILABLE', 'Provider host could not be resolved');
    }
  }
  if (candidates.length === 0) {
    throw new AppError('PROVIDER_UNAVAILABLE', 'Provider host could not be resolved');
  }
  for (const candidate of candidates) assertAddressAllowed(candidate.address, policy);
  const chosen = candidates[0] as { address: string; family: number };
  return {
    url,
    address: chosen.address,
    family: chosen.family === 6 ? 6 : 4,
  };
}

export function validateUrlShape(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError('ENDPOINT_NOT_ALLOWED', 'Provider URL is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('ENDPOINT_NOT_ALLOWED', 'Provider URL must use http or https');
  }
  if (url.username || url.password) {
    throw new AppError('ENDPOINT_NOT_ALLOWED', 'Provider URL must not contain credentials');
  }
  if (url.hash)
    throw new AppError('ENDPOINT_NOT_ALLOWED', 'Provider URL must not contain a fragment');
  return url;
}
