import {
  validateExternalImageUrl,
  resolveAndValidateExternalUrl,
  createPinnedHttpsFetch
} from '../../../utils/urlSecurity.js';

/**
 * Base Abstract Provider for Centralized Image Management System
 * Enforces Zero-Cost Policy, SSRF Protection, Connection-Level DNS Rebinding Pinning,
 * Redirect Validation, Rate Limiting, and Standardized Metadata Extraction.
 */

const ALLOWED_IMAGE_MIME_PATTERN = /^image\/(jpeg|jpg|png|webp|gif|avif|svg\+xml)\b/i;
const MAX_REDIRECT_HOPS = 3;

export class BaseImageProvider {
  constructor(name, options = {}) {
    this.name = name;
    this.isFreeTier = true;
    this.maxRequestsPerMinute = options.maxRequestsPerMinute || 60;
    this.dailyRequestLimit = options.dailyRequestLimit || 10000;
    this.hasCustomFetch = Boolean(options.fetchImpl);
    this.addressBlockCheck = options.addressBlockCheck || undefined;
    this.dnsLookup = options.dnsLookup || null;
    this.fetchImpl =
      options.fetchImpl ||
      createPinnedHttpsFetch({
        httpsModule: options.httpsModule,
        ca: options.ca,
        addressBlockCheck: this.addressBlockCheck
      });
  }

  /**
   * Search for candidate images based on query and geographical location
   */
  async search(query, options = {}) {
    throw new Error(`search() must be implemented by ${this.name} provider`);
  }

  /**
   * Performs a redirect-safe & DNS-rebinding-pinned fetch across hops.
   */
  async safeFetchWithRedirects(initialUrl, fetchOptions = {}) {
    let currentUrl = initialUrl;
    const useDnsValidation = Boolean(this.dnsLookup) || !this.hasCustomFetch;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const check = useDnsValidation
        ? await resolveAndValidateExternalUrl(currentUrl, {
            dnsLookup: this.dnsLookup || undefined,
            dnsTimeoutMs: fetchOptions.dnsTimeoutMs,
            addressBlockCheck: this.addressBlockCheck
          })
        : validateExternalImageUrl(currentUrl, {
            addressBlockCheck: this.addressBlockCheck
          });

      if (!check.valid) {
        return {
          blocked: true,
          status: check.status,
          isTransient: Boolean(check.isTransient),
          isTimeout: Boolean(check.isTimeout),
          error: check.error
        };
      }

      const res = await this.fetchImpl(currentUrl, {
        ...fetchOptions,
        resolvedRecords: check.resolvedRecords,
        redirect: 'manual'
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          return { blocked: false, res, finalUrl: currentUrl };
        }
        const resolvedNext = new URL(location, currentUrl).toString();
        const redirectCheck = useDnsValidation
          ? await resolveAndValidateExternalUrl(resolvedNext, {
              dnsLookup: this.dnsLookup || undefined,
              dnsTimeoutMs: fetchOptions.dnsTimeoutMs,
              addressBlockCheck: this.addressBlockCheck
            })
          : validateExternalImageUrl(resolvedNext, {
              addressBlockCheck: this.addressBlockCheck
            });

        if (!redirectCheck.valid) {
          return {
            blocked: true,
            status: redirectCheck.status,
            isTransient: Boolean(redirectCheck.isTransient),
            isTimeout: Boolean(redirectCheck.isTimeout),
            error: `SSRF Redirect Block: ${redirectCheck.error}`
          };
        }
        currentUrl = resolvedNext;
        continue;
      }

      return { blocked: false, res, finalUrl: currentUrl };
    }

    return {
      blocked: true,
      status: 400,
      error: 'Too many redirects during image verification'
    };
  }

  /**
   * Performs a bounded JSON GET request via the SSRF-hardened, DNS-pinned transport.
   */
  async safeFetchJson(url, { headers = {}, timeoutMs = 10000, dnsTimeoutMs } = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const outcome = await this.safeFetchWithRedirects(url, {
        method: 'GET',
        signal: controller.signal,
        dnsTimeoutMs,
        readBody: true,
        headers: {
          Accept: 'application/json',
          ...headers
        }
      });

      if (outcome.blocked) {
        return {
          ok: false,
          blocked: true,
          status: outcome.status ?? 403,
          error: outcome.error
        };
      }

      const { res, finalUrl } = outcome;
      if (!res.ok) {
        return {
          ok: false,
          blocked: false,
          status: res.status,
          finalUrl
        };
      }

      const data = await res.json();
      return {
        ok: true,
        blocked: false,
        status: res.status,
        finalUrl,
        remoteAddress: res.remoteAddress || null,
        data
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Verify an image URL's availability, MIME type, content headers, and redirect safety
   */
  async verifyUrl(url, timeoutMs = 6000) {
    try {
      const initialCheck = validateExternalImageUrl(url);
      if (!initialCheck.valid) {
        return {
          isAccessible: false,
          status: initialCheck.status,
          isTransient: false,
          error: initialCheck.error
        };
      }

      const startTime = Date.now();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      const customUserAgent =
        'ExploreIndia/2.0 (https://github.com/explore-india; tourist-platform@exploreindia.org) BuiltInFetch/2.0';

      let outcome;
      try {
        outcome = await this.safeFetchWithRedirects(initialCheck.normalizedUrl, {
          method: 'HEAD',
          signal: controller.signal,
          headers: { 'User-Agent': customUserAgent }
        });

        // Fall back to byte-range GET when HEAD fails or CDN rejects HEAD (403/405/501)
        if (
          !outcome.blocked &&
          (outcome.res.status === 405 || outcome.res.status === 403 || outcome.res.status === 501)
        ) {
          outcome = await this.safeFetchWithRedirects(outcome.finalUrl, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Range: 'bytes=0-1024',
              'User-Agent': customUserAgent
            }
          });
        }
      } catch (headErr) {
        if (controller.signal.aborted || headErr?.name === 'AbortError') {
          throw headErr;
        }
        outcome = await this.safeFetchWithRedirects(initialCheck.normalizedUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Range: 'bytes=0-1024',
            'User-Agent': customUserAgent
          }
        });
      } finally {
        clearTimeout(timeoutId);
      }

      const responseTime = Date.now() - startTime;

      if (outcome.blocked) {
        return {
          isAccessible: false,
          status: outcome.status ?? 403,
          responseTimeMs: responseTime,
          isTransient: Boolean(outcome.isTransient),
          error: outcome.error
        };
      }

      const { res, finalUrl } = outcome;
      const contentType = (res.headers.get('content-type') || '').trim();
      const isAllowedImageMime = ALLOWED_IMAGE_MIME_PATTERN.test(contentType);
      const contentLengthHeader = res.headers.get('content-length');
      const contentLength = contentLengthHeader !== null ? Number(contentLengthHeader) : null;
      const hasValidSize = contentLength === null || (!Number.isNaN(contentLength) && contentLength > 0);

      if ((res.ok || res.status === 206) && isAllowedImageMime && hasValidSize) {
        return {
          isAccessible: true,
          status: res.status,
          responseTimeMs: responseTime,
          contentType,
          contentLength,
          isTransient: false,
          redirectedUrl: finalUrl !== url ? finalUrl : null
        };
      }

      const isRateLimited = res.status === 429;
      const isTransient = isRateLimited || res.status === 408 || (res.status >= 500 && res.status <= 504);

      return {
        isAccessible: false,
        status: res.status,
        responseTimeMs: responseTime,
        contentType,
        isRateLimited,
        isTransient,
        error: isRateLimited
          ? 'Rate limited (HTTP 429)'
          : !isAllowedImageMime && res.ok
            ? `Invalid MIME type: ${contentType || 'unknown'}`
            : `HTTP ${res.status}: Not a valid image or inaccessible`
      };
    } catch (err) {
      const isTimeout = err.name === 'AbortError';
      return {
        isAccessible: false,
        status: 0,
        isRateLimited: false,
        isTransient: true,
        isTimeout,
        error: isTimeout ? 'Request timed out' : err.message
      };
    }
  }

  /**
   * Standardize candidate metadata envelope
   */
  normalizeCandidate(data) {
    return {
      providerName: this.name,
      providerImageId: data.providerImageId,
      originalUrl: data.originalUrl,
      displayUrl: data.displayUrl || data.originalUrl,
      thumbnailUrl: data.thumbnailUrl || data.displayUrl || data.originalUrl,
      sourcePageUrl: data.sourcePageUrl,
      title: data.title || 'Tourism Photograph',
      description: data.description || '',
      altText: data.altText || data.title || 'Regional Scenery',
      photographerName: data.photographerName || 'Wikimedia Contributor',
      photographerUrl: data.photographerUrl || null,
      licenseName: data.licenseName || 'CC BY-SA',
      licenseVersion: data.licenseVersion || '4.0',
      licenseUrl: data.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/',
      attributionText: data.attributionText || '',
      width: data.width || 800,
      height: data.height || 600,
      format: data.format || 'image/jpeg',
      qualityScore: data.qualityScore || 85,
      geographicConfidence: data.geographicConfidence || 'district_headquarters'
    };
  }
}

export default BaseImageProvider;
