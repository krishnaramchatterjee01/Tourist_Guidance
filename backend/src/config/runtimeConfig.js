const VALID_APP_ROLES = new Set(['public_api', 'cims_worker', 'combined']);
const VALID_CSP_MODES = new Set([
  'off',
  'disabled',
  'false',
  'report-only',
  'report_only',
  'reportonly',
  'enforce'
]);

function parseOptionalBoolFlag(rawValue, flagName, defaultValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(
    `CONFIG_VALIDATION_ERROR: Invalid boolean value '${rawValue}' for ${flagName}. Expected 'true' or 'false'.`
  );
}

/**
 * Resolves the active runtime process role.
 * Defaults strictly to 'public_api' during server boot unless explicitly overridden.
 */
export function resolveAppRole({ defaultRole = null, strict = true } = {}) {
  const raw = process.env.APP_ROLE;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return defaultRole || (process.env.NODE_ENV === 'test' ? 'combined' : 'public_api');
  }
  const clean = String(raw).trim().toLowerCase();
  if (!VALID_APP_ROLES.has(clean)) {
    if (strict) {
      throw new Error(
        `CONFIG_VALIDATION_ERROR: Invalid APP_ROLE '${raw}'. Supported roles: public_api, cims_worker, combined.`
      );
    }
    return 'public_api';
  }
  return clean;
}

export function isCimsPrivilegeAllowed(role = resolveAppRole()) {
  return role === 'cims_worker' || role === 'combined';
}

export function resolveReadCacheEnabled({ strict = false } = {}) {
  if (strict) {
    return parseOptionalBoolFlag(process.env.ENABLE_READ_CACHE, 'ENABLE_READ_CACHE', false);
  }
  return String(process.env.ENABLE_READ_CACHE || '').trim().toLowerCase() === 'true';
}

export function resolveSafeCspMode({ strict = true } = {}) {
  const raw = process.env.CSP_MODE;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 'report-only';
  }
  const normalized = String(raw).trim().toLowerCase();
  if (!VALID_CSP_MODES.has(normalized)) {
    if (strict) {
      throw new Error(
        `CONFIG_VALIDATION_ERROR: Invalid CSP_MODE '${raw}'. Supported: report-only, enforce, off.`
      );
    }
    return 'report-only';
  }
  if (normalized === 'off' || normalized === 'disabled' || normalized === 'false') return 'off';
  if (normalized === 'enforce') return 'enforce';
  return 'report-only';
}

export function resolveCimsSchedulerDisabled({ strict = false, role = resolveAppRole({ strict }) } = {}) {
  const disabledFlag = strict
    ? parseOptionalBoolFlag(process.env.DISABLE_CIMS_SCHEDULER, 'DISABLE_CIMS_SCHEDULER', true)
    : process.env.DISABLE_CIMS_SCHEDULER !== 'false';

  if (!isCimsPrivilegeAllowed(role)) return true;
  if (process.env.NODE_ENV === 'test') return true;
  return disabledFlag;
}

export function resolveCimsBackgroundRecoveryDisabled({ strict = false, role = resolveAppRole({ strict }) } = {}) {
  const disabledFlag = strict
    ? parseOptionalBoolFlag(process.env.DISABLE_CIMS_BACKGROUND_RECOVERY, 'DISABLE_CIMS_BACKGROUND_RECOVERY', true)
    : process.env.DISABLE_CIMS_BACKGROUND_RECOVERY !== 'false';

  if (!isCimsPrivilegeAllowed(role)) return true;
  if (process.env.NODE_ENV === 'test') return true;
  return disabledFlag;
}

export function validateFrontendUrl(rawUrl, fieldName = 'FRONTEND_URL') {
  if (rawUrl === undefined || rawUrl === null || String(rawUrl).trim() === '') {
    return 'http://localhost:3000';
  }
  const trimmed = String(rawUrl).trim();
  if (trimmed === '*' || trimmed.includes('*')) {
    throw new Error(`CONFIG_VALIDATION_ERROR: Wildcard origin '${trimmed}' is forbidden in ${fieldName}.`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`CONFIG_VALIDATION_ERROR: Malformed URL in ${fieldName}: '${trimmed}'.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`CONFIG_VALIDATION_ERROR: Unsupported protocol '${parsed.protocol}' in ${fieldName}.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`CONFIG_VALIDATION_ERROR: Embedded credentials are forbidden in ${fieldName}.`);
  }
  return parsed.origin;
}

/**
 * Validates full startup configuration and enforces strict fail-closed separation rules.
 */
export function validateRuntimeConfiguration({ defaultRole = null } = {}) {
  const role = resolveAppRole({ defaultRole, strict: true });
  const readCacheEnabled = resolveReadCacheEnabled({ strict: true });
  const cspMode = resolveSafeCspMode({ strict: true });
  const schedulerDisabled = resolveCimsSchedulerDisabled({ strict: true, role });
  const recoveryDisabled = resolveCimsBackgroundRecoveryDisabled({ strict: true, role });
  const frontendUrl = validateFrontendUrl(process.env.FRONTEND_URL, 'FRONTEND_URL');
  const cimsFrontendUrl = process.env.CIMS_FRONTEND_URL
    ? validateFrontendUrl(process.env.CIMS_FRONTEND_URL, 'CIMS_FRONTEND_URL')
    : null;

  resolveOutboxOperationalConfig({ strict: true });

  if (role === 'cims_worker') {
    const missing = [];
    if (!process.env.CIMS_DB_USER || !String(process.env.CIMS_DB_USER).trim()) missing.push('CIMS_DB_USER');
    if (process.env.CIMS_DB_PASSWORD === undefined || String(process.env.CIMS_DB_PASSWORD) === '') {
      missing.push('CIMS_DB_PASSWORD');
    }
    if (!process.env.CIMS_DB_NAME || !String(process.env.CIMS_DB_NAME).trim()) missing.push('CIMS_DB_NAME');
    if (!process.env.CIMS_ADMIN_KEY || !String(process.env.CIMS_ADMIN_KEY).trim()) missing.push('CIMS_ADMIN_KEY');
    if (missing.length > 0) {
      throw new Error(
        `CIMS_CONFIG_ERROR: Dedicated privileged CIMS credentials required for APP_ROLE='cims_worker' (missing: ${missing.join(', ')}). Silent fallback to public DB credentials is forbidden.`
      );
    }
  }

  return {
    role,
    readCacheEnabled,
    cspMode,
    schedulerDisabled,
    recoveryDisabled,
    frontendUrl,
    cimsFrontendUrl
  };
}

function parseStrictBoundedInt(rawValue, name, defaultValue, min, max, strict = true) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return defaultValue;
  }
  const clean = String(rawValue).trim();
  if (!/^-?\d+$/.test(clean)) {
    if (strict) {
      throw new Error(`CONFIG_VALIDATION_ERROR: Invalid integer value '${rawValue}' for ${name}.`);
    }
    return defaultValue;
  }
  const num = Number(clean);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    if (strict) {
      throw new Error(
        `CONFIG_VALIDATION_ERROR: Value '${rawValue}' for ${name} must be an integer between ${min} and ${max}.`
      );
    }
    return Math.min(Math.max(Number.isFinite(num) ? num : defaultValue, min), max);
  }
  return num;
}

/**
 * Validates and resolves CTDMS outbox recovery, gap retention, polling, and cleanup configuration.
 * Enforces cross-parameter compatibility invariants before runtime pollers or retention workers activate.
 */
export function resolveOutboxOperationalConfig({ strict = true } = {}) {
  const outboxRetentionHours = parseStrictBoundedInt(
    process.env.CTDMS_OUTBOX_RETENTION_HOURS,
    'CTDMS_OUTBOX_RETENTION_HOURS',
    168,
    1,
    8760,
    strict
  );
  const gapRetentionMs = parseStrictBoundedInt(
    process.env.CTDMS_OUTBOX_GAP_RETENTION_MS,
    'CTDMS_OUTBOX_GAP_RETENTION_MS',
    60000,
    0,
    86_400_000,
    strict
  );
  const maxLateMs = outboxRetentionHours * 3_600_000;
  const defaultLateMs = Math.max(gapRetentionMs, Math.min(168 * 3_600_000, maxLateMs));
  const lateGapRetentionMs = parseStrictBoundedInt(
    process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS,
    'CTDMS_OUTBOX_LATE_GAP_RETENTION_MS',
    defaultLateMs,
    0,
    8760 * 3_600_000,
    strict
  );
  if (lateGapRetentionMs < gapRetentionMs) {
    if (strict) {
      throw new Error(
        `CONFIG_VALIDATION_ERROR: CTDMS_OUTBOX_LATE_GAP_RETENTION_MS (${lateGapRetentionMs}) must be >= CTDMS_OUTBOX_GAP_RETENTION_MS (${gapRetentionMs}).`
      );
    }
  }
  if (lateGapRetentionMs > maxLateMs) {
    if (strict) {
      throw new Error(
        `CONFIG_VALIDATION_ERROR: CTDMS_OUTBOX_LATE_GAP_RETENTION_MS (${lateGapRetentionMs}) exceeds CTDMS_OUTBOX_RETENTION_HOURS window (${maxLateMs} ms).`
      );
    }
  }
  const reconcileRangesPerPoll = parseStrictBoundedInt(
    process.env.CTDMS_RECONCILE_RANGES_PER_POLL,
    'CTDMS_RECONCILE_RANGES_PER_POLL',
    10,
    1,
    50,
    strict
  );
  const maxProcessedHistory = parseStrictBoundedInt(
    process.env.OUTBOX_MAX_HISTORY,
    'OUTBOX_MAX_HISTORY',
    2000,
    10,
    50_000,
    strict
  );
  const outboxQueryLimit = parseStrictBoundedInt(
    process.env.CTDMS_OUTBOX_QUERY_LIMIT,
    'CTDMS_OUTBOX_QUERY_LIMIT',
    200,
    1,
    200,
    strict
  );
  const pollIntervalMs = parseStrictBoundedInt(
    process.env.CTDMS_POLL_INTERVAL_MS,
    'CTDMS_POLL_INTERVAL_MS',
    2000,
    50,
    3_600_000,
    strict
  );
  const effectiveLateMs = Math.min(Math.max(lateGapRetentionMs, gapRetentionMs), maxLateMs);
  if (effectiveLateMs > 0 && pollIntervalMs > effectiveLateMs && strict) {
    throw new Error(
      `CONFIG_VALIDATION_ERROR: CTDMS_POLL_INTERVAL_MS (${pollIntervalMs}) exceeds effective late gap retention window (${effectiveLateMs} ms).`
    );
  }
  const outboxRecoveryIntervalMs = parseStrictBoundedInt(
    process.env.OUTBOX_RECOVERY_INTERVAL_MS,
    'OUTBOX_RECOVERY_INTERVAL_MS',
    15000,
    50,
    3_600_000,
    strict
  );
  const cleanupBatchSize = parseStrictBoundedInt(
    process.env.CTDMS_CLEANUP_BATCH_SIZE,
    'CTDMS_CLEANUP_BATCH_SIZE',
    500,
    1,
    2000,
    strict
  );
  const cleanupMaxBatches = parseStrictBoundedInt(
    process.env.CTDMS_CLEANUP_MAX_BATCHES,
    'CTDMS_CLEANUP_MAX_BATCHES',
    20,
    1,
    100,
    strict
  );

  return {
    outboxRetentionHours,
    gapRetentionMs,
    lateGapRetentionMs: effectiveLateMs,
    reconcileRangesPerPoll,
    maxProcessedHistory,
    outboxQueryLimit,
    pollIntervalMs,
    outboxRecoveryIntervalMs,
    cleanupBatchSize,
    cleanupMaxBatches
  };
}

export default {
  resolveAppRole,
  isCimsPrivilegeAllowed,
  resolveReadCacheEnabled,
  resolveSafeCspMode,
  resolveCimsSchedulerDisabled,
  resolveCimsBackgroundRecoveryDisabled,
  validateFrontendUrl,
  validateRuntimeConfiguration,
  resolveOutboxOperationalConfig
};
