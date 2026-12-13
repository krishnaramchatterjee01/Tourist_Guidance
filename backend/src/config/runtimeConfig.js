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

export default {
  resolveAppRole,
  isCimsPrivilegeAllowed,
  resolveReadCacheEnabled,
  resolveSafeCspMode,
  resolveCimsSchedulerDisabled,
  resolveCimsBackgroundRecoveryDisabled,
  validateFrontendUrl,
  validateRuntimeConfiguration
};
