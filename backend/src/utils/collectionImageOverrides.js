import fs from 'node:fs';

const SIDECAR_URL = new URL('../services/images/collectionItemAttributionOverrides.json', import.meta.url);
const RAW_SIDECAR = JSON.parse(fs.readFileSync(SIDECAR_URL, 'utf8'));

function normalizeName(value) {
  return String(value ?? '').trim().toLowerCase();
}

function buildKey(collectionSlug, itemId) {
  const slug = String(collectionSlug ?? '').trim().toLowerCase();
  const id = Number(itemId);
  if (!slug || !Number.isInteger(id) || id <= 0) return null;
  return `${slug}:${id}`;
}

const ENTRIES = Object.freeze(
  (Array.isArray(RAW_SIDECAR?.entries) ? RAW_SIDECAR.entries : []).map((entry) =>
    Object.freeze({ ...entry })
  )
);

const OVERRIDE_MAP = new Map();
for (const entry of ENTRIES) {
  const key = buildKey(entry.collectionSlug, entry.itemId);
  if (key) OVERRIDE_MAP.set(key, entry);
}

/**
 * Returns the strict, code-managed override for a collection_items row,
 * or null if the item does not match an approved unlinked override entry.
 * Automatically yields to live CIMS imagery once place_id or online_image_id is populated.
 */
export function findCollectionItemImageOverride(row) {
  if (!row || typeof row !== 'object') return null;
  if (row.place_id !== null && row.place_id !== undefined) return null;
  if (row.online_image_id !== null && row.online_image_id !== undefined) return null;
  if (row.online_image_url) return null;

  const key = buildKey(row.collection_slug, row.id);
  if (!key) return null;

  const entry = OVERRIDE_MAP.get(key);
  if (!entry) return null;

  if (row.collection_id !== undefined && row.collection_id !== null && Number(row.collection_id) !== entry.collectionId) {
    return null;
  }

  if (normalizeName(row.destination_name) !== normalizeName(entry.destinationName)) {
    return null;
  }

  return entry;
}

/**
 * Applies a verified Wikimedia Commons image and attribution contract to a matching
 * unlinked collection_items row without modifying unrelated rows or CIMS identifiers.
 */
export function applyCollectionItemImageOverride(row) {
  const override = findCollectionItemImageOverride(row);
  if (!override) return row;

  return {
    ...row,
    image_url: override.imageUrl,
    local_image_url: row.local_image_url ?? row.image_url ?? null,
    online_image_id: null,
    provider_image_id: String(override.commonsPageId),
    online_image_url: override.imageUrl,
    online_thumbnail_url: override.thumbnailUrl || override.imageUrl,
    image_provider: override.provider,
    image_photographer: override.creator,
    image_license: override.license,
    image_license_url: override.licenseUrl,
    image_attribution: override.attribution,
    image_source_url: override.sourcePageUrl,
    image_status: 'verified_collection_override'
  };
}

/**
 * Returns cloned, public-safe attribution records for the /credits page and API consumers.
 */
export function getCollectionItemImageOverrides() {
  return ENTRIES.map((entry) => ({
    collectionSlug: entry.collectionSlug,
    collectionId: entry.collectionId,
    itemId: entry.itemId,
    destinationName: entry.destinationName,
    displayScope: entry.displayScope,
    commonsPageId: entry.commonsPageId,
    originalFileTitle: entry.originalFileTitle,
    imageUrl: entry.imageUrl,
    thumbnailUrl: entry.thumbnailUrl,
    provider: entry.provider,
    creator: entry.creator,
    sourcePageUrl: entry.sourcePageUrl,
    license: entry.license,
    licenseUrl: entry.licenseUrl,
    attribution: entry.attribution,
    dimensions: entry.dimensions,
    replacesDefect: entry.replacesDefect,
    modificationStatement: entry.modificationStatement,
    verifiedAt: entry.verifiedAt
  }));
}

export default {
  findCollectionItemImageOverride,
  applyCollectionItemImageOverride,
  getCollectionItemImageOverrides
};
