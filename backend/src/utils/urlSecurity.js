import dns from 'dns';

/**
 * URL security, validation, and normalization helpers for CIMS.
 * Guards against SSRF/private network targets and DNS rebinding while preserving valid query parameters.
 */

const MAX_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  '0.0.0.0',
  '::',
  '::1',
  'metadata.google.internal'
]);

/**
 * Checks whether an IPv4 string belongs to loopback, private, link-local,
 * carrier-grade NAT, or reserved ranges.
 */
function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // Carrier-grade NAT
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark testing
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Checks whether an IPv6 literal belongs to loopback, unspecified, unique-local,
 * link-local, or IPv4-mapped private addresses.
 */
function isPrivateOrReservedIpv6(hostname) {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean.includes(':')) return false;

  if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:1') {
    return true;
  }

  // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1)
  const v4DottedMatch = clean.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4DottedMatch) {
    return isPrivateOrReservedIpv4(v4DottedMatch[1]);
  }

  // WHATWG URL normalizes ::ffff:127.0.0.1 into hex pairs ::ffff:7f00:1 or 0:0:0:0:0:ffff:7f00:1
  const v4HexMatch = clean.match(/(?:^|:)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (v4HexMatch) {
    const hi = parseInt(v4HexMatch[1], 16);
    const lo = parseInt(v4HexMatch[2], 16);
    const reconstructedIpv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrReservedIpv4(reconstructedIpv4);
  }

  // Unique local fc00::/7 (fc.. or fd..) and link-local fe80::/10 (fe8..fe9..fea..feb..)
  if (/^(fc|fd)/i.test(clean) || /^fe[89ab]/i.test(clean)) {
    return true;
  }

  return false;
}

export function isBlockedHostname(rawHostname) {
  if (!rawHostname || typeof rawHostname !== 'string') return true;
  const hostname = rawHostname.toLowerCase().trim().replace(/\.$/, '');
  if (!hostname) return true;

  if (BLOCKED_HOSTNAMES.has(hostname)) return true;
  if (
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.home.arpa')
  ) {
    return true;
  }

  const ipv4Literal = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  if (ipv4Literal.test(hostname)) {
    return isPrivateOrReservedIpv4(hostname);
  }

  if (hostname.startsWith('[') || hostname.includes(':')) {
    return isPrivateOrReservedIpv6(hostname);
  }

  return false;
}

/**
 * Validates an external URL strictly for CIMS server-side fetch / verification / persistence.
 */
export function validateExternalImageUrl(rawUrl, options = {}) {
  const { allowHttp = false } = options;

  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, status: 400, error: 'URL must be a non-empty string' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
    return { valid: false, status: 400, error: 'Invalid URL length' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, status: 400, error: 'Malformed URL' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, status: 400, error: 'Embedded credentials are not allowed in image URLs' };
  }

  if (isBlockedHostname(parsed.hostname)) {
    return { valid: false, status: 403, error: 'SSRF Block: Private or internal network addresses prohibited' };
  }

  const isHttps = parsed.protocol === 'https:';
  const isHttp = parsed.protocol === 'http:';
  if (!isHttps && !(allowHttp && isHttp)) {
    return { valid: false, status: 400, error: 'Insecure protocol: HTTPS required' };
  }

  return { valid: true, normalizedUrl: trimmed, parsed };
}

export function isSafeExternalUrl(rawUrl, options = {}) {
  return validateExternalImageUrl(rawUrl, options).valid;
}

/**
 * Validates both the lexical URL and all DNS-resolved IP addresses to guard against DNS rebinding.
 */
export async function resolveAndValidateExternalUrl(rawUrl, options = {}) {
  const lexical = validateExternalImageUrl(rawUrl, options);
  if (!lexical.valid) return lexical;

  const hostname = lexical.parsed.hostname.replace(/^\[|\]$/g, '');
  const isLiteralIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
  if (isLiteralIp || options.skipDnsLookup) {
    return lexical;
  }

  const lookupFn = options.dnsLookup || ((host, opts) => dns.promises.lookup(host, opts));
  try {
    const records = await lookupFn(hostname, { all: true });
    const list = Array.isArray(records) ? records : [records];
    if (list.length === 0) {
      return { valid: false, status: 403, error: 'SSRF DNS Block: No DNS records returned' };
    }
    for (const rec of list) {
      const addr = typeof rec === 'string' ? rec : rec?.address;
      if (!addr || isBlockedHostname(addr)) {
        return {
          valid: false,
          status: 403,
          error: `SSRF DNS Rebinding Block: Resolved address '${addr || 'unknown'}' is restricted`
        };
      }
    }
    return { ...lexical, resolvedAddresses: list.map((r) => (typeof r === 'string' ? r : r.address)) };
  } catch (err) {
    return {
      valid: false,
      status: 0,
      isTransient: true,
      error: `DNS lookup failed: ${err.message}`
    };
  }
}

/**
 * Safely normalizes a display URL (external HTTPS or app-relative /path) without
 * stripping query parameters or silently rewriting http:// to https://.
 */
export function normalizeImageUrl(rawUrl, options = {}) {
  const { allowRelative = true, allowDataSvg = false } = options;
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed === '/assets/images/destination-placeholder.svg') {
    return '/images/destination-placeholder.svg';
  }

  if (trimmed.startsWith('/')) {
    return allowRelative ? trimmed : null;
  }

  if (trimmed.startsWith('data:image/svg+xml')) {
    return allowDataSvg ? trimmed : null;
  }

  const check = validateExternalImageUrl(trimmed);
  return check.valid ? check.normalizedUrl : null;
}

export default {
  isBlockedHostname,
  validateExternalImageUrl,
  resolveAndValidateExternalUrl,
  isSafeExternalUrl,
  normalizeImageUrl
};
