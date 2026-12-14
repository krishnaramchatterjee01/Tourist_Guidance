import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const LIVE_DATABASE_NAME = 'explore_india';
const SAFE_ISOLATED_DB_RE = /^explore_india_[a-z0-9_]*test[a-z0-9_]*$/i;

export function parseBackendEnvConfig() {
  const envFile = path.resolve('backend/.env');
  const altFile = path.resolve('.env');
  const rawEnvCfg = fs.existsSync(envFile)
    ? dotenv.parse(fs.readFileSync(envFile))
    : fs.existsSync(altFile)
      ? dotenv.parse(fs.readFileSync(altFile))
      : {};
  return {
    rawEnvCfg,
    dbPort: Number(rawEnvCfg.DB_PORT || process.env.DB_PORT || 3306)
  };
}

export function assertIsolatedDbTarget(dbName, user) {
  const cleanDb = typeof dbName === 'string' ? dbName.trim() : '';
  if (!cleanDb || cleanDb.toLowerCase() === LIVE_DATABASE_NAME || !SAFE_ISOLATED_DB_RE.test(cleanDb)) {
    throw new Error(
      `ISOLATED_TEST_CONFIG_ERROR: Refusing non-isolated target database '${cleanDb}'. Live '${LIVE_DATABASE_NAME}' is strictly forbidden.`
    );
  }
  const cleanUser = typeof user === 'string' ? user.trim() : '';
  if (!cleanUser || cleanUser === 'root') {
    throw new Error(
      `ISOLATED_TEST_CONFIG_ERROR: Refusing privileged database user '${cleanUser}' for isolated tests.`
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

export function configureIsolatedPhase5Env({
  enableReadCache = 'true',
  cspMode = 'enforce',
  nodeEnv = 'test',
  cimsAdminKey = null
} = {}) {
  const ISO_DB = 'explore_india_phase5_test';
  const ISO_USER = 'phase5_test_user';
  const ISO_PASS = requireIsolatedTestPassword('PHASE5_TEST_DB_PASSWORD', {
    expectedDb: ISO_DB,
    expectedUser: ISO_USER,
    errorPrefix: 'PHASE5_ISOLATED_TEST_CONFIG_ERROR'
  });
  const { rawEnvCfg, dbPort } = parseBackendEnvConfig();
  const DB_HOST = '127.0.0.1';

  process.env.DB_HOST = DB_HOST;
  process.env.DB_PORT = String(dbPort);
  process.env.DB_USER = ISO_USER;
  process.env.DB_PASSWORD = ISO_PASS;
  process.env.DB_NAME = ISO_DB;
  if (nodeEnv) process.env.NODE_ENV = nodeEnv;
  if (enableReadCache !== null) process.env.ENABLE_READ_CACHE = String(enableReadCache);
  if (cspMode) process.env.CSP_MODE = cspMode;
  process.env.DISABLE_CIMS_SCHEDULER = 'true';
  process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'true';
  if (cimsAdminKey) {
    process.env.CIMS_ADMIN_KEY = cimsAdminKey;
  }

  return { ISO_DB, ISO_USER, ISO_PASS, DB_HOST, DB_PORT: dbPort, rawEnvCfg };
}

export function configureIsolatedCimsEnv({ nodeEnv = 'test', cimsAdminKey = null } = {}) {
  const ISOLATED_DB_NAME = 'explore_india_cims_test';
  const ISOLATED_DB_USER = 'cims_test_user';
  const ISOLATED_DB_HOST = '127.0.0.1';
  const ISOLATED_DB_PASSWORD = requireIsolatedTestPassword('CIMS_TEST_DB_PASSWORD', {
    expectedDb: ISOLATED_DB_NAME,
    expectedUser: ISOLATED_DB_USER,
    errorPrefix: 'CIMS_ISOLATED_TEST_CONFIG_ERROR'
  });
  const { rawEnvCfg, dbPort } = parseBackendEnvConfig();

  process.env.DB_HOST = ISOLATED_DB_HOST;
  process.env.DB_PORT = String(dbPort);
  process.env.DB_USER = ISOLATED_DB_USER;
  process.env.DB_PASSWORD = ISOLATED_DB_PASSWORD;
  process.env.DB_NAME = ISOLATED_DB_NAME;
  process.env.DISABLE_CIMS_SCHEDULER = 'true';
  process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'true';
  if (nodeEnv) process.env.NODE_ENV = nodeEnv;
  if (cimsAdminKey) {
    process.env.CIMS_ADMIN_KEY = cimsAdminKey;
  }

  return {
    ISOLATED_DB_NAME,
    ISOLATED_DB_USER,
    ISOLATED_DB_HOST,
    ISOLATED_DB_PASSWORD,
    DB_PORT: dbPort,
    rawEnvCfg
  };
}

export default {
  parseBackendEnvConfig,
  assertIsolatedDbTarget,
  requireIsolatedTestPassword,
  createEphemeralTestAdminKey,
  configureIsolatedPhase5Env,
  configureIsolatedCimsEnv
};
