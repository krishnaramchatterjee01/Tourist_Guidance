import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_RESEARCH_ROOT = path.resolve(__dirname, '../../database/research');
export const SUPPORTED_MANIFEST_VERSIONS = new Set(['1.0.0']);

const REQUIRED_INPUT_KEYS = [
  'destinations',
  'accommodations',
  'distances',
  'imageCandidates',
  'sources',
  'reconciliationRules'
];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isWithinRoot(candidateRealPath, rootRealPath) {
  const rel = path.relative(rootRealPath, candidateRealPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolves a manifest or input file path safely, preventing path traversal and symlink escapes
 * outside approved directories.
 */
export function resolveSafeApprovedPath(baseDir, inputPath, approvedRoots = [DEFAULT_RESEARCH_ROOT], label = 'path') {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error(`CTDMS_MANIFEST_ERROR: Missing or non-string ${label}.`);
  }
  if (inputPath.includes('\0')) {
    throw new Error(`CTDMS_MANIFEST_ERROR: Null byte detected in ${label}.`);
  }

  const normalizedRoots = (Array.isArray(approvedRoots) ? approvedRoots : [approvedRoots]).map((r) => {
    if (!fs.existsSync(r)) {
      throw new Error(`CTDMS_MANIFEST_ERROR: Approved root directory does not exist: ${r}`);
    }
    return fs.realpathSync(r);
  });

  const combined = path.isAbsolute(inputPath) ? inputPath : path.resolve(baseDir, inputPath);
  if (!fs.existsSync(combined)) {
    throw new Error(`CTDMS_MANIFEST_ERROR: Resolved ${label} does not exist: ${inputPath}`);
  }

  const realTarget = fs.realpathSync(combined);
  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new Error(`CTDMS_MANIFEST_ERROR: Resolved ${label} is not a regular file: ${inputPath}`);
  }

  const insideApproved = normalizedRoots.some((rootReal) => isWithinRoot(realTarget, rootReal));
  if (!insideApproved) {
    throw new Error(
      `CTDMS_SECURITY_BLOCKED: Path traversal or symlink escape rejected for ${label}: '${inputPath}'.`
    );
  }

  return realTarget;
}

function readAndHashJson(filePath, label) {
  const rawBuf = fs.readFileSync(filePath);
  const sha256 = sha256Buffer(rawBuf);
  let parsed;
  try {
    parsed = JSON.parse(rawBuf.toString('utf8'));
  } catch (err) {
    throw new Error(`CTDMS_MANIFEST_ERROR: Invalid JSON in ${label} (${filePath}): ${err.message}`);
  }
  return { filePath, sha256, bytes: rawBuf.length, data: parsed };
}

function unwrapArrayPayload(payload, preferredKey, label) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object' && Array.isArray(payload[preferredKey])) {
    return payload[preferredKey];
  }
  throw new Error(`CTDMS_MANIFEST_ERROR: Expected array or '${preferredKey}' array inside ${label}.`);
}

/**
 * Validates declarative manifest structure and enforces Phase 4 safety policy constraints.
 */
export function validateManifestEnvelope(manifest, { enforcePhase4Locks = true } = {}) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('CTDMS_MANIFEST_ERROR: Manifest root must be a JSON object.');
  }

  if (!SUPPORTED_MANIFEST_VERSIONS.has(manifest.manifestVersion)) {
    errors.push(
      `Unsupported manifestVersion '${manifest.manifestVersion}'. Supported: ${[...SUPPORTED_MANIFEST_VERSIONS].join(', ')}`
    );
  }
  if (!manifest.stateSlug || !SLUG_RE.test(manifest.stateSlug)) {
    errors.push(`Invalid stateSlug '${manifest.stateSlug}'.`);
  }
  if (!manifest.districtSlug || !SLUG_RE.test(manifest.districtSlug)) {
    errors.push(`Invalid districtSlug '${manifest.districtSlug}'.`);
  }
  if (!Number.isInteger(manifest.districtIdExpected) || manifest.districtIdExpected <= 0) {
    errors.push(`districtIdExpected must be a positive integer, got '${manifest.districtIdExpected}'.`);
  }
  if (manifest.districtAbout !== null && typeof manifest.districtAbout !== 'string') {
    errors.push('districtAbout must be a string or null.');
  }
  if (!manifest.inputs || typeof manifest.inputs !== 'object' || Array.isArray(manifest.inputs)) {
    errors.push('Missing inputs object in manifest.');
  } else {
    for (const key of REQUIRED_INPUT_KEYS) {
      if (!manifest.inputs[key] || typeof manifest.inputs[key] !== 'string') {
        errors.push(`Missing required manifest input key 'inputs.${key}'.`);
      }
    }
  }
  if (!Array.isArray(manifest.legacyReconciliation)) {
    errors.push('legacyReconciliation must be an array.');
  }
  if (!manifest.policyFlags || typeof manifest.policyFlags !== 'object') {
    errors.push('Missing policyFlags object.');
  } else if (enforcePhase4Locks) {
    if (manifest.policyFlags.allowSchemaMigration !== false) {
      errors.push('Phase 4 policy violation: allowSchemaMigration must be false.');
    }
    if (manifest.policyFlags.allowNewDistrictInsertion !== false) {
      errors.push('Phase 4 policy violation: allowNewDistrictInsertion must be false.');
    }
    if (manifest.policyFlags.activateCimsMappings !== false) {
      errors.push('Phase 4 policy violation: activateCimsMappings must be false.');
    }
    if (manifest.policyFlags.requireDryRunApproval !== true) {
      errors.push('Phase 4 policy violation: requireDryRunApproval must be true.');
    }
  }

  if (errors.length > 0) {
    throw new Error(`CTDMS_MANIFEST_ERROR: ${errors.join(' | ')}`);
  }
}

/**
 * Loads, path-validates, hashes, and normalizes a declarative district manifest and all input artifacts.
 */
export function loadManifest(manifestPath, options = {}) {
  const {
    approvedRoots = [DEFAULT_RESEARCH_ROOT],
    enforcePhase4Locks = true
  } = options;

  const baseDir = process.cwd();
  const realManifestPath = resolveSafeApprovedPath(baseDir, manifestPath, approvedRoots, 'manifest');
  const manifestDir = path.dirname(realManifestPath);
  const manifestFile = readAndHashJson(realManifestPath, 'manifest');
  const manifest = manifestFile.data;

  validateManifestEnvelope(manifest, { enforcePhase4Locks });

  const resolvedInputs = {};
  const inputChecksums = { manifest: manifestFile.sha256 };

  for (const key of REQUIRED_INPUT_KEYS) {
    const safeInputPath = resolveSafeApprovedPath(
      manifestDir,
      manifest.inputs[key],
      approvedRoots,
      `inputs.${key}`
    );
    const loaded = readAndHashJson(safeInputPath, `inputs.${key}`);
    resolvedInputs[key] = loaded;
    inputChecksums[key] = loaded.sha256;
  }

  let trackingRegister = null;
  if (manifest.inputs.trackingRegister) {
    const safeRegPath = resolveSafeApprovedPath(
      manifestDir,
      manifest.inputs.trackingRegister,
      approvedRoots,
      'inputs.trackingRegister'
    );
    trackingRegister = readAndHashJson(safeRegPath, 'inputs.trackingRegister');
    inputChecksums.trackingRegister = trackingRegister.sha256;
  }

  let rawDestinations = unwrapArrayPayload(resolvedInputs.destinations.data, 'destinations', 'inputs.destinations');
  const rawAccommodations = unwrapArrayPayload(
    resolvedInputs.accommodations.data,
    'accommodations',
    'inputs.accommodations'
  );
  let rawDistances = unwrapArrayPayload(resolvedInputs.distances.data, 'distances', 'inputs.distances');
  let rawImageCandidates = unwrapArrayPayload(
    resolvedInputs.imageCandidates.data,
    'candidates',
    'inputs.imageCandidates'
  );
  const rawSources = unwrapArrayPayload(resolvedInputs.sources.data, 'sources', 'inputs.sources');
  const rawReconciliationRules = resolvedInputs.reconciliationRules.data;
  if (!rawReconciliationRules || typeof rawReconciliationRules !== 'object') {
    throw new Error('CTDMS_MANIFEST_ERROR: inputs.reconciliationRules must be a JSON object or array.');
  }

  // Optional Purulia-style tracking register scope filter (keeps canonical research JSON read-only!)
  const approvedScopeStatuses = manifest.policyFlags?.approvedRegisterStatuses;
  let scopedDestinations = rawDestinations;
  let scopedImageCandidates = rawImageCandidates;
  let scopedDistances = rawDistances;
  const registerMetadataBySlug = new Map();
  let excludedByRegisterCount = 0;
  let excludedImageCandidatesCount = 0;

  if (trackingRegister && Array.isArray(trackingRegister.data?.candidates)) {
    const allowedSet = new Set(
      Array.isArray(approvedScopeStatuses) && approvedScopeStatuses.length > 0
        ? approvedScopeStatuses
        : ['EXISTING_VERIFIED', 'EXISTING_REQUIRES_CORRECTION', 'MISSING_VERIFIED_READY_TO_ADD']
    );
    const approvedEntries = trackingRegister.data.candidates.filter((c) => allowedSet.has(c.primaryResolutionStatus));
    const approvedSlugs = new Set(approvedEntries.map((c) => c.slug));
    for (const c of approvedEntries) {
      registerMetadataBySlug.set(c.slug, c);
    }
    const bySlug = new Map(rawDestinations.map((d) => [d.slug, d]));
    scopedDestinations = approvedEntries.map((entry) => {
      const match = bySlug.get(entry.slug);
      if (!match) {
        throw new Error(
          `CTDMS_MANIFEST_ERROR: Approved register candidate '${entry.slug}' not found in inputs.destinations.`
        );
      }
      return {
        ...match,
        _resolutionStatus: entry.primaryResolutionStatus,
        _preserveCoreIdentity:
          entry.primaryResolutionStatus === 'EXISTING_VERIFIED' || Boolean(manifest.policyFlags?.preserveExistingCoreIdentity)
      };
    });
    excludedByRegisterCount = rawDestinations.filter((d) => !approvedSlugs.has(d.slug)).length;

    const scopedSourceIds = new Set(scopedDestinations.map((d) => d.sourceId));
    scopedImageCandidates = rawImageCandidates.filter((m) =>
      scopedSourceIds.has(m.spotSourceId || m.destinationSourceId) ||
      approvedSlugs.has(m.spotSlug || m.destinationSlug)
    );
    excludedImageCandidatesCount = rawImageCandidates.length - scopedImageCandidates.length;

    scopedDistances = rawDistances.filter((dRow) => {
      const dSlug = dRow.destinationSlug || dRow.spotSlug;
      const dSrc = dRow.destinationSourceId;
      return (!dSlug || approvedSlugs.has(dSlug)) && (!dSrc || scopedSourceIds.has(dSrc));
    });
  }

  // Build composite checksum deterministically over sorted input keys + manifest hash
  const sortedChecksumPayload = Object.keys(inputChecksums)
    .sort()
    .map((k) => `${k}:${inputChecksums[k]}`)
    .join('|');
  const compositeInputChecksum = sha256Buffer(Buffer.from(sortedChecksumPayload, 'utf8'));

  return {
    manifestPath: realManifestPath,
    manifestVersion: manifest.manifestVersion,
    stateSlug: manifest.stateSlug,
    districtSlug: manifest.districtSlug,
    districtIdExpected: manifest.districtIdExpected,
    districtAbout: manifest.districtAbout,
    legacyReconciliation: manifest.legacyReconciliation,
    policyFlags: { ...manifest.policyFlags },
    inputPaths: Object.fromEntries(Object.entries(resolvedInputs).map(([k, v]) => [k, v.filePath])),
    inputChecksums,
    compositeInputChecksum,
    datasets: {
      destinations: scopedDestinations,
      rawDestinationsCount: rawDestinations.length,
      excludedByRegisterCount,
      excludedImageCandidatesCount,
      accommodations: rawAccommodations,
      distances: scopedDistances,
      imageCandidates: scopedImageCandidates,
      sources: rawSources,
      reconciliationRules: rawReconciliationRules,
      trackingRegister: trackingRegister?.data || null,
      registerMetadataBySlug
    }
  };
}

export default {
  DEFAULT_RESEARCH_ROOT,
  SUPPORTED_MANIFEST_VERSIONS,
  resolveSafeApprovedPath,
  validateManifestEnvelope,
  loadManifest
};
