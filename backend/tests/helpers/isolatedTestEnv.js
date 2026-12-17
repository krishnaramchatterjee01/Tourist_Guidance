import crypto from 'node:crypto';

const LIVE_DATABASE_NAME = 'explore_india';
const SAFE_ISOLATED_DB_RE = /^explore_india_[a-z0-9_]*test[a-z0-9_]*$/i;

// Historical suites open raw connections, including administrative retries.
// Do not read backend/.env or export live settings into those test processes.
export function parseBackendEnvConfig() {
  throw new Error('DB_POLICY: historical test environment disabled pending verified fixture setup');
}

export function assertIsolatedDbTarget(dbName, user) {
  const cleanDb = typeof dbName === 'string' ? dbName.trim() : '';
  if (!cleanDb || cleanDb.toLowerCase() === LIVE_DATABASE_NAME || !SAFE_ISOLATED_DB_RE.test(cleanDb)) {
    throw new Error(
      'ISOLATED_TEST_CONFIG_ERROR: Refusing non-isolated database'
    );
  }
  const cleanUser = typeof user === 'string' ? user.trim() : '';
  if (!cleanUser || cleanUser.toLowerCase() === 'root') {
    throw new Error(
      'ISOLATED_TEST_CONFIG_ERROR: Refusing privileged database user'
    );
  }
  return { cleanDb, cleanUser };
}

export function requireIsolatedTestPassword(
  envVarName,
  { expectedDb, expectedUser, errorPrefix = 'ISOLATED_TEST_CONFIG_ERROR' } = {}
) {
  if (expectedDb || expectedUser) {
    assertIsolatedDbTarget(expectedDb, expectedUser);
  }
  const raw = typeof process.env[envVarName] === 'string' ? process.env[envVarName].trim() : '';
  if (!raw) {
    throw new Error(
      `${errorPrefix}: ${envVarName} environment variable is required and must be non-empty before initializing isolated tests for '${expectedDb || 'isolated_test'}'.`
    );
  }
  return raw;
}

export function createEphemeralTestAdminKey(prefix = 'test-ephemeral') {
  return `${prefix}-${crypto.randomBytes(16).toString('hex')}`;
}

export function configureIsolatedPhase5Env() {
  return parseBackendEnvConfig();
}

export function configureIsolatedCimsEnv() {
  return parseBackendEnvConfig();
}

export default {
  parseBackendEnvConfig,
  assertIsolatedDbTarget,
  requireIsolatedTestPassword,
  createEphemeralTestAdminKey,
  configureIsolatedPhase5Env,
  configureIsolatedCimsEnv
};
