import dns from 'dns';
import https from 'https';
import net from 'net';

/**
 * URL security, validation, and normalization helpers for CIMS.
 * Guards against SSRF/private network targets and DNS rebinding (with socket IP pinning)
 * while preserving valid query parameters.
 */

export const MAX_URL_LENGTH = 2048;
export const DEFAULT_DNS_TIMEOUT_MS = 2000;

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

  // Unique local fc00::/7, link-local fe80::/10, multicast ff00::/8, documentation 2001:db8::/32
  if (
    /^(fc|fd)/i.test(clean) ||
    /^fe[89ab]/i.test(clean) ||
    /^ff/i.test(clean) ||
    /^2001:0?db8:/i.test(clean)
  ) {
    return true;
  }

  // IPv4-compatible IPv6 ::a.b.c.d (WHATWG ::xxxx:yyyy)
  const compatHexMatch = clean.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (compatHexMatch) {
    const hi = parseInt(compatHexMatch[1], 16);
    const lo = parseInt(compatHexMatch[2], 16);
    const reconstructedIpv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrReservedIpv4(reconstructedIpv4);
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
  const { allowHttp = false, addressBlockCheck = isBlockedHostname } = options;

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

  if (addressBlockCheck(parsed.hostname)) {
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
 * Validates both the lexical URL and all DNS-resolved IP addresses with bounded lookup timeout
 * to guard against DNS rebinding and slow DNS DoS.
 */
export async function resolveAndValidateExternalUrl(rawUrl, options = {}) {
  const addressBlockCheck = options.addressBlockCheck || isBlockedHostname;
  const lexical = validateExternalImageUrl(rawUrl, options);
  if (!lexical.valid) return lexical;

  const hostname = lexical.parsed.hostname.replace(/^\[|\]$/g, '');
  const isLiteralIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
  if (isLiteralIp || options.skipDnsLookup) {
    const family = net.isIP(hostname) || undefined;
    const records = isLiteralIp ? [{ address: hostname, family }] : [];
    return {
      ...lexical,
      resolvedRecords: records,
      resolvedAddresses: records.map((r) => r.address)
    };
  }

  const lookupFn = options.dnsLookup || ((host, opts) => dns.promises.lookup(host, opts));
  const dnsTimeoutMs = Number(options.dnsTimeoutMs) > 0 ? Number(options.dnsTimeoutMs) : DEFAULT_DNS_TIMEOUT_MS;

  let timeoutId = null;
  try {
    const records = await Promise.race([
      Promise.resolve(lookupFn(hostname, { all: true })),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          const err = new Error('DNS lookup timed out');
          err.name = 'AbortError';
          reject(err);
        }, dnsTimeoutMs);
      })
    ]);

    const list = Array.isArray(records) ? records : [records];
    if (list.length === 0) {
      return { valid: false, status: 403, error: 'SSRF DNS Block: No DNS records returned' };
    }

    const validatedRecords = [];
    for (const rec of list) {
      const addr = typeof rec === 'string' ? rec : rec?.address;
      if (!addr || addressBlockCheck(addr)) {
        return {
          valid: false,
          status: 403,
          error: `SSRF DNS Rebinding Block: Resolved address '${addr || 'unknown'}' is restricted`
        };
      }
      const family = (typeof rec === 'object' && rec?.family) || net.isIP(addr) || 4;
      validatedRecords.push({ address: addr, family });
    }

    return {
      ...lexical,
      resolvedRecords: validatedRecords,
      resolvedAddresses: validatedRecords.map((r) => r.address)
    };
  } catch (err) {
    return {
      valid: false,
      status: 0,
      isTransient: true,
      isTimeout: err?.name === 'AbortError',
      error: `DNS lookup failed: ${err.message}`
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Creates a strict socket-level DNS lookup callback pinned exclusively to pre-validated public IPs.
 * Prevents TOCTOU DNS rebinding between validation and TCP/TLS connect.
 */
export function createPinnedLookup(expectedHostname, pinnedRecords = [], options = {}) {
  const addressBlockCheck = options.addressBlockCheck || isBlockedHostname;
  const normalizedExpected = String(expectedHostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  const safeRecords = (Array.isArray(pinnedRecords) ? pinnedRecords : []).filter(
    (rec) => rec?.address && !addressBlockCheck(rec.address)
  );

  return (lookupHostname, opts, cb) => {
    let callback = cb;
    let lookupOpts = opts;
    if (typeof opts === 'function') {
      callback = opts;
      lookupOpts = {};
    }

    const normalizedLookup = String(lookupHostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!normalizedLookup || normalizedLookup !== normalizedExpected) {
      return callback(new Error(`SSRF Pinning Block: Unexpected lookup host '${lookupHostname}'`));
    }

    if (safeRecords.length === 0) {
      return callback(new Error(`SSRF Pinning Block: No validated IPs available for '${lookupHostname}'`));
    }

    if (lookupOpts && lookupOpts.all) {
      return callback(null, safeRecords);
    }

    const primary = safeRecords[0];
    return callback(null, primary.address, primary.family || net.isIP(primary.address) || 4);
  };
}

/**
 * Creates a fetch-compatible HTTPS client that pins TCP socket resolution to pre-validated IPs
 * while preserving TLS SNI (`servername`) and Host certificate validation.
 */
export function createPinnedHttpsFetch({
  httpsModule = https,
  ca = undefined,
  addressBlockCheck = isBlockedHostname,
  maxBodyBytes = 5 * 1024 * 1024
} = {}) {
  return (rawUrl, fetchOptions = {}) =>
    new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch (err) {
        return reject(err);
      }

      if (parsed.protocol !== 'https:') {
        return reject(new Error('Insecure protocol: HTTPS required for pinned fetch'));
      }

      const effectiveBlockCheck = fetchOptions.addressBlockCheck || addressBlockCheck;
      const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '');
      const isLiteralIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(cleanHost) || cleanHost.includes(':');
      const resolvedRecords =
        Array.isArray(fetchOptions.resolvedRecords) && fetchOptions.resolvedRecords.length > 0
          ? fetchOptions.resolvedRecords
          : isLiteralIp && !effectiveBlockCheck(cleanHost)
            ? [{ address: cleanHost, family: net.isIP(cleanHost) || 4 }]
            : [];

      if (resolvedRecords.length === 0) {
        return reject(new Error(`SSRF Pinning Block: Missing validated IP records for '${cleanHost}'`));
      }

      if (fetchOptions.signal?.aborted) {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        return reject(abortErr);
      }

      const pinnedLookup = createPinnedLookup(cleanHost, resolvedRecords, {
        addressBlockCheck: effectiveBlockCheck
      });
      const readBody = Boolean(fetchOptions.readBody);
      const effectiveCa = fetchOptions.ca || ca;

      let settled = false;
      const reqOptions = {
        protocol: 'https:',
        hostname: cleanHost,
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: fetchOptions.method || 'GET',
        headers: {
          Host: parsed.host,
          ...(fetchOptions.headers || {})
        },
        servername: net.isIP(cleanHost) ? undefined : cleanHost,
        lookup: pinnedLookup
      };

      if (effectiveCa) {
        reqOptions.ca = effectiveCa;
      }

      const req = httpsModule.request(reqOptions, (res) => {
        if (settled) {
          res.destroy();
          return;
        }

        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers || {})) {
          if (Array.isArray(v)) {
            for (const val of v) headers.append(k, val);
          } else if (v !== undefined) {
            headers.set(k, String(v));
          }
        }

        const socketRemoteAddress = res.socket?.remoteAddress || req.socket?.remoteAddress || null;
        const status = res.statusCode || 0;
        const ok = status >= 200 && status < 300;

        if (!readBody) {
          settled = true;
          if (fetchOptions.signal) {
            fetchOptions.signal.removeEventListener('abort', onAbort);
          }
          // Release socket cleanly; verification inspects status/headers without buffering full body
          res.destroy();
          resolve({
            status,
            ok,
            headers,
            url: rawUrl,
            remoteAddress: socketRemoteAddress
          });
          return;
        }

        const chunks = [];
        let totalBytes = 0;
        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBodyBytes) {
            settled = true;
            if (fetchOptions.signal) {
              fetchOptions.signal.removeEventListener('abort', onAbort);
            }
            res.destroy();
            reject(new Error(`Response body exceeded maximum allowed limit of ${maxBodyBytes} bytes`));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (settled) return;
          settled = true;
          if (fetchOptions.signal) {
            fetchOptions.signal.removeEventListener('abort', onAbort);
          }
          const rawBody = Buffer.concat(chunks).toString('utf8');
          resolve({
            status,
            ok,
            headers,
            url: rawUrl,
            remoteAddress: socketRemoteAddress,
            async text() {
              return rawBody;
            },
            async json() {
              return JSON.parse(rawBody);
            }
          });
        });

        res.on('error', (err) => {
          if (settled) return;
          settled = true;
          if (fetchOptions.signal) {
            fetchOptions.signal.removeEventListener('abort', onAbort);
          }
          reject(err);
        });
      });

      const onAbort = () => {
        if (settled) return;
        settled = true;
        req.destroy();
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      };

      if (fetchOptions.signal) {
        fetchOptions.signal.addEventListener('abort', onAbort, { once: true });
      }

      req.on('error', (err) => {
        if (settled) return;
        settled = true;
        if (fetchOptions.signal) {
          fetchOptions.signal.removeEventListener('abort', onAbort);
        }
        reject(err);
      });

      req.end();
    });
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
  createPinnedLookup,
  createPinnedHttpsFetch,
  isSafeExternalUrl,
  normalizeImageUrl
};
