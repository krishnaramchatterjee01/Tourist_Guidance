import { normalizeImageUrl } from './urlSecurity.js';

export const CANONICAL_FALLBACK_IMAGE = '/images/destination-placeholder.svg';
export const LEGACY_BROKEN_PLACEHOLDER_PATH = '/assets/images/destination-placeholder.svg';

/**
 * Normalizes local fallback paths and repairs the non-existent legacy placeholder path.
 */
export function normalizeFallbackPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (trimmed === LEGACY_BROKEN_PLACEHOLDER_PATH) {
    return CANONICAL_FALLBACK_IMAGE;
  }
  return trimmed;
}

/**
 * Converts DB IDs into clean positive integers when valid, or null otherwise.
 */
export function parsePositiveInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

/**
 * Builds consistent attribution text from structured provider/photographer/license metadata.
 */
export function buildAttributionText({ attribution, photographer, license, provider } = {}) {
  if (attribution && typeof attribution === 'string' && attribution.trim()) {
    return attribution.trim();
  }
  const parts = [];
  if (photographer && String(photographer).trim()) {
    parts.push(`Photo by ${String(photographer).trim()}`);
  }
  if (license && String(license).trim()) {
    parts.push(`(${String(license).trim()})`);
  } else if (provider && String(provider).trim()) {
    parts.push(`via ${String(provider).trim()}`);
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * Builds a normalized image candidate object or returns null if the candidate URL is absent/invalid.
 */
export function buildImageCandidate(source = {}, role = 'primary') {
  if (!source) return null;

  const url = normalizeImageUrl(source.url, { allowRelative: true, allowDataSvg: false });
  if (!url) return null;

  const thumbnailUrl = normalizeImageUrl(source.thumbnailUrl, { allowRelative: true, allowDataSvg: false }) || url;
  const onlineImageId = parsePositiveInt(source.onlineImageId);
  const provider = source.provider || null;
  const photographer = source.photographer || null;
  const license = source.license || null;
  const licenseUrl = normalizeImageUrl(source.licenseUrl, { allowRelative: false });
  const sourcePageUrl = normalizeImageUrl(source.sourcePageUrl, { allowRelative: false });
  const status = source.status || (onlineImageId ? 'verified' : null);

  return {
    onlineImageId,
    providerImageId: source.providerImageId || null,
    url,
    thumbnailUrl,
    provider,
    photographer,
    license,
    licenseUrl,
    sourcePageUrl,
    attribution: buildAttributionText({
      attribution: source.attribution,
      photographer,
      license,
      provider
    }),
    status,
    role
  };
}

/**
 * Resolves primary, backup, hero, and local fallback candidates consistently for any entity row.
 * Guarantees that onlineImageId and attribution always match the actively selected candidate
 * and are cleared (null) when only a local fallback/placeholder is active.
 */
export function resolveEntityImageContract(row = {}, options = {}) {
  const { forcePlaceholderFallback = false } = options;

  const primaryCandidate = buildImageCandidate(
    {
      onlineImageId: row.online_image_id ?? row.primary_online_image_id ?? row.onlineImageId,
      providerImageId: row.provider_image_id ?? row.primary_provider_image_id ?? row.providerImageId,
      url: row.online_image_url ?? row.primary_image_url,
      thumbnailUrl: row.online_thumbnail_url ?? row.primary_thumbnail_url,
      provider: row.image_provider ?? row.primary_image_provider ?? row.provider,
      photographer: row.image_photographer ?? row.primary_image_photographer ?? row.photographer,
      license: row.image_license ?? row.primary_image_license ?? row.license,
      licenseUrl: row.image_license_url ?? row.primary_image_license_url ?? row.licenseUrl,
      sourcePageUrl: row.image_source_url ?? row.primary_image_source_url ?? row.sourcePageUrl,
      attribution: row.image_attribution ?? row.primary_image_attribution ?? row.attribution,
      status: row.image_status ?? row.primary_image_status
    },
    'primary'
  );

  const backupCandidate = buildImageCandidate(
    {
      onlineImageId: row.backup_online_image_id ?? row.backupOnlineImageId,
      providerImageId: row.backup_provider_image_id ?? row.backupProviderImageId,
      url: row.backup_image_url ?? row.backupImage,
      thumbnailUrl: row.backup_thumbnail_url ?? row.backupThumbnailUrl,
      provider: row.backup_image_provider ?? row.backupProvider,
      photographer: row.backup_image_photographer ?? row.backupPhotographer,
      license: row.backup_image_license ?? row.backupLicense,
      licenseUrl: row.backup_image_license_url ?? row.backupLicenseUrl,
      sourcePageUrl: row.backup_image_source_url ?? row.backupSourcePageUrl,
      attribution: row.backup_image_attribution ?? row.backupAttribution,
      status: row.backup_image_status ?? row.backupImageStatus
    },
    'backup'
  );

  const heroCandidate = buildImageCandidate(
    {
      onlineImageId: row.hero_online_image_id ?? row.heroOnlineImageId,
      providerImageId: row.hero_provider_image_id ?? row.heroProviderImageId,
      url: row.hero_online_image_url ?? row.hero_image_url,
      thumbnailUrl: row.hero_thumbnail_url ?? row.hero_image_url,
      provider: row.hero_image_provider,
      photographer: row.hero_image_photographer,
      license: row.hero_image_license,
      licenseUrl: row.hero_image_license_url,
      sourcePageUrl: row.hero_image_source_url,
      attribution: row.hero_image_attribution,
      status: row.hero_image_status
    },
    'hero'
  );

  const activeOnline = primaryCandidate || backupCandidate || null;
  const secondaryBackup = primaryCandidate && backupCandidate ? backupCandidate : null;

  const rawRowImage = normalizeFallbackPath(row.local_image_url ?? row.image_url);
  const safeFallback = forcePlaceholderFallback
    ? CANONICAL_FALLBACK_IMAGE
    : (rawRowImage || CANONICAL_FALLBACK_IMAGE);

  const finalImage = activeOnline?.url || safeFallback;
  const finalThumb = activeOnline?.thumbnailUrl || activeOnline?.url || safeFallback;
  const finalHero = heroCandidate?.url || normalizeFallbackPath(row.hero_image_url) || finalImage;
  const isPlaceholder = finalImage === CANONICAL_FALLBACK_IMAGE;

  return {
    image: finalImage,
    thumbnailUrl: finalThumb,
    heroImage: finalHero,
    backupImage: secondaryBackup ? secondaryBackup.url : (backupCandidate && !primaryCandidate ? null : (backupCandidate?.url || null)),
    backupThumbnailUrl: secondaryBackup?.thumbnailUrl || null,
    backupOnlineImageId: secondaryBackup?.onlineImageId || null,
    backupPhotographer: secondaryBackup?.photographer || null,
    backupLicense: secondaryBackup?.license || null,
    backupLicenseUrl: secondaryBackup?.licenseUrl || null,
    backupAttribution: secondaryBackup?.attribution || null,
    backupSourcePageUrl: secondaryBackup?.sourcePageUrl || null,
    backupProvider: secondaryBackup?.provider || null,
    backupImageMeta: secondaryBackup || null,

    onlineImageId: activeOnline ? activeOnline.onlineImageId : null,
    providerImageId: activeOnline ? activeOnline.providerImageId : null,
    provider: activeOnline ? activeOnline.provider : null,
    photographer: activeOnline ? activeOnline.photographer : null,
    license: activeOnline ? activeOnline.license : null,
    licenseUrl: activeOnline ? activeOnline.licenseUrl : null,
    attribution: activeOnline ? activeOnline.attribution : null,
    sourcePageUrl: activeOnline ? activeOnline.sourcePageUrl : null,
    imageStatus: activeOnline ? (activeOnline.status || 'verified') : (isPlaceholder ? 'placeholder' : 'local_fallback'),
    isPlaceholder,

    imageMeta: activeOnline,
    heroOnlineImageId: heroCandidate?.onlineImageId || activeOnline?.onlineImageId || null,
    heroImageMeta: heroCandidate || activeOnline || null
  };
}

export default {
  CANONICAL_FALLBACK_IMAGE,
  LEGACY_BROKEN_PLACEHOLDER_PATH,
  normalizeFallbackPath,
  parsePositiveInt,
  buildAttributionText,
  buildImageCandidate,
  resolveEntityImageContract
};
