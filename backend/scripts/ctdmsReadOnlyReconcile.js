import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import {
  LIVE,
  READONLY_AUDIT_SQL_TEMPLATES,
  SESSION_READ_ONLY_SQL,
  openReadonlyAuditConnection
} from '../src/config/databasePolicy.js';
import { loadManifest } from '../src/ctdms/manifestLoader.js';
import { validateLoadedDataset } from '../src/ctdms/schemaValidator.js';
import { reconcileManifestWithDb } from '../src/ctdms/reconciliationEngine.js';
import {
  canonicalJson,
  formatDbDate,
  normalizeDecimal,
  parseDbJson
} from '../src/ctdms/ctdmsRepository.js';
import { evaluateCimsCandidateCompatibility } from '../src/ctdms/cimsCompatibility.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

export const EXPECTED_TARGET = Object.freeze({
  environment: LIVE,
  role: 'readonly_audit',
  host: '127.0.0.1',
  port: 3306,
  database: 'explore_india',
  user: 'mcp_readonly',
  expectedVersion: '8.0.46',
  expectedServerUuid: 'e76d96f5-e17c-11f1-9830-7deb24ee4072',
  expectedDataDirectory: 'C:/ProgramData/MySQL/MySQL Server 8.0/Data'
});

export { SESSION_READ_ONLY_SQL };
export const READONLY_SQL_TEMPLATES = READONLY_AUDIT_SQL_TEMPLATES;

const FORBIDDEN_SQL_PATTERNS = [
  /;/,
  /--/,
  /#/,
  /\/\*/,
  /\*\//,
  /\bINTO\s+(?:OUTFILE|DUMPFILE)\b/i,
  /\bFOR\s+(?:UPDATE|SHARE)\b/i,
  /\bLOCK\s+IN\s+SHARE\s+MODE\b/i,
  /\b(?:GET_LOCK|RELEASE_LOCK|IS_FREE_LOCK|IS_USED_LOCK|SLEEP|BENCHMARK|LOAD_FILE|UUID_SHORT|SYS_EXEC|SYS_EVAL)\s*\(/i,
  /\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|RENAME|GRANT|REVOKE|CALL|DO|HANDLER|PREPARE|EXECUTE|DEALLOCATE|FLUSH|RESET|PURGE|KILL|SHUTDOWN|LOAD|LOCK|UNLOCK|ANALYZE|OPTIMIZE|REPAIR|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|XA)\b/i
];

/**
 * Validates that an SQL query is strictly an approved fixed read-only template.
 * Always validates `registeredTemplateKey` BEFORE allowing SET SESSION TRANSACTION READ ONLY (A6).
 */
export function assertSafeReadOnlySql(sql, { registeredTemplateKey = null } = {}) {
  const normalized = String(sql || '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    throw new Error('READONLY_GUARD: Empty SQL statement rejected.');
  }

  const registeredValues = new Set(Object.values(READONLY_SQL_TEMPLATES));
  if (registeredTemplateKey !== null && registeredTemplateKey !== undefined) {
    if (typeof registeredTemplateKey !== 'string' || !Object.hasOwn(READONLY_SQL_TEMPLATES, registeredTemplateKey)) {
      throw new Error('READONLY_GUARD: Unregistered SQL template key rejected.');
    }
    const expected = READONLY_SQL_TEMPLATES[registeredTemplateKey];
    if (expected !== normalized) {
      throw new Error('READONLY_GUARD: Query does not match specified registered template key.');
    }
  } else if (normalized !== SESSION_READ_ONLY_SQL && !registeredValues.has(normalized)) {
    throw new Error('READONLY_GUARD: Arbitrary unregistered SQL rejected.');
  }

  for (const pat of FORBIDDEN_SQL_PATTERNS) {
    if (pat.test(normalized)) {
      throw new Error('READONLY_GUARD: Forbidden SQL construct rejected.');
    }
  }

  if (/^SET\b/i.test(normalized)) {
    if (normalized !== SESSION_READ_ONLY_SQL) {
      throw new Error('READONLY_GUARD: Unauthorized SET session statement rejected.');
    }
    return normalized;
  }

  if (!/^(?:SELECT|SHOW)\s+/i.test(normalized)) {
    throw new Error('READONLY_GUARD: Only approved SELECT/SHOW read templates are allowed.');
  }

  return normalized;
}

/**
 * Parses and validates grants returned by SHOW GRANTS FOR CURRENT_USER().
 * Fails closed using exact full-line anchored expressions limited strictly to
 * USAGE ON *.* and SELECT ON explore_india.* for the expected principal (A3).
 */
export function assertStrictlyReadOnlyGrants(grantRows, expectedAccount = 'mcp_readonly@127.0.0.1') {
  if (!Array.isArray(grantRows) || grantRows.length === 0) {
    throw new Error('READONLY_GUARD: Empty SHOW GRANTS result.');
  }

  const grants = [];
  const seen = new Set();
  for (const row of grantRows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('READONLY_GUARD: Malformed SHOW GRANTS row rejected.');
    }
    const vals = Object.values(row);
    if (vals.length !== 1 || typeof vals[0] !== 'string' || !vals[0].trim()) {
      throw new Error('READONLY_GUARD: Malformed SHOW GRANTS column structure rejected.');
    }
    const trimmed = vals[0].trim();
    if (seen.has(trimmed)) {
      throw new Error('READONLY_GUARD: Duplicate grant row rejected.');
    }
    seen.add(trimmed);
    grants.push(trimmed);
  }

  const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expectedBacktickUser = expectedAccount
    .split('@')
    .map((part) => `\`${part}\``)
    .join('@');
  const escapedUser = escapeRegex(expectedBacktickUser);

  const exactPrincipalTailRe = new RegExp(`\\s+TO\\s+${escapedUser}$`, 'i');
  const exactUsageRe = new RegExp(`^GRANT\\s+USAGE\\s+ON\\s+\\*\\.\\*\\s+TO\\s+${escapedUser}$`, 'i');
  const exactExploreSelectRe = new RegExp(
    `^GRANT\\s+SELECT\\s+ON\\s+\`explore\\\\_india\`\\.\\*\\s+TO\\s+${escapedUser}$`,
    'i'
  );

  let hasUsage = false;
  let hasSelectExploreIndia = false;
  for (const trimmed of grants) {
    if (/\bWITH\s+GRANT\s+OPTION\b/i.test(trimmed)) {
      throw new Error('READONLY_GUARD: GRANT OPTION forbidden.');
    }
    if (!exactPrincipalTailRe.test(trimmed)) {
      throw new Error('READONLY_GUARD: Grant principal mismatch.');
    }
    if (exactUsageRe.test(trimmed)) {
      hasUsage = true;
      continue;
    }
    if (exactExploreSelectRe.test(trimmed)) {
      hasSelectExploreIndia = true;
      continue;
    }
    throw new Error('READONLY_GUARD: Non-readonly or out-of-scope privilege detected.');
  }

  if (!hasUsage || !hasSelectExploreIndia) {
    throw new Error('READONLY_GUARD: Missing GRANT USAGE ON *.* or GRANT SELECT ON explore_india.*.');
  }
  return grants;
}

/**
 * Loads ONLY non-secret certificate & physical identity keys from backend/.env when omitted in process.env.
 * Never loads or exposes database passwords into process.env from .env.
 */
export function loadPinnedNonSecretEnvConfig(envFilePath = path.join(REPO_ROOT, 'backend/.env')) {
  const allowedKeys = new Set([
    'DB_SERVER_UUID',
    'DB_DATA_DIRECTORY',
    'DB_TLS_CA_BASE64',
    'DB_TLS_SERVER_CERT_BASE64'
  ]);
  const out = {};
  if (fs.existsSync(envFilePath)) {
    const raw = fs.readFileSync(envFilePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
      if (m && allowedKeys.has(m[1])) {
        out[m[1]] = m[2].trim();
      }
    }
  }
  return out;
}

async function queryTemplate(conn, templateKey, params = []) {
  assertSafeReadOnlySql(READONLY_SQL_TEMPLATES[templateKey], {
    registeredTemplateKey: templateKey
  });
  if (typeof conn?.executeTemplate === 'function') {
    return conn.executeTemplate(templateKey, params);
  }
  throw new Error('READONLY_GUARD: Restricted executeTemplate connection boundary required.');
}

/**
 * Verifies Task E2 mandatory identity, TLS cipher/version, transaction read-only state,
 * effective runtime roles (A3), and effective grants (A3, A5).
 */
export async function verifyTaskE2SecurityGate(conn) {
  await queryTemplate(conn, 'SET_SESSION_READ_ONLY');

  const [[idRow]] = await queryTemplate(conn, 'E2_SERVER_IDENTITY');
  if (!idRow) {
    throw new Error('E2_GATE_FAILED: Empty server identity result.');
  }
  if (idRow.version !== EXPECTED_TARGET.expectedVersion) {
    throw new Error('E2_GATE_FAILED: Version mismatch against expected MySQL 8.0.46 target.');
  }
  if (String(idRow.server_uuid).toLowerCase() !== EXPECTED_TARGET.expectedServerUuid) {
    throw new Error('E2_GATE_FAILED: Server UUID mismatch against expected target.');
  }
  if (Number(idRow.port) !== EXPECTED_TARGET.port) {
    throw new Error('E2_GATE_FAILED: Port mismatch against expected target.');
  }
  const normalizedDataDir = String(idRow.datadir || '').replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
  if (normalizedDataDir !== EXPECTED_TARGET.expectedDataDirectory.toLowerCase()) {
    throw new Error('E2_GATE_FAILED: Datadir mismatch against expected target.');
  }
  const expectedAccount = `${EXPECTED_TARGET.user}@${EXPECTED_TARGET.host}`;
  if (idRow.db !== EXPECTED_TARGET.database || idRow.account !== expectedAccount) {
    throw new Error('E2_GATE_FAILED: Database or authenticated principal mismatch.');
  }
  if (idRow.login !== undefined && idRow.login !== expectedAccount && idRow.login !== `${EXPECTED_TARGET.user}@localhost`) {
    throw new Error('E2_GATE_FAILED: Unexpected session login host mismatch.');
  }
  if (Number(idRow.tx_read_only) !== 1) {
    throw new Error('E2_GATE_FAILED: Session transaction read-only mode did not enforce tx_read_only=1.');
  }

  const [[roleRow]] = await queryTemplate(conn, 'E2_EFFECTIVE_ROLES');
  const currentRole = String(roleRow?.current_role ?? '').trim().toUpperCase();
  const mandatoryRoles = String(roleRow?.mandatory_roles ?? '').trim();
  const activateAllRoles = Number(roleRow?.activate_all_roles_on_login);
  const connectionIdNum = Number(roleRow?.connection_id);
  if (
    !roleRow ||
    currentRole !== 'NONE' ||
    mandatoryRoles !== '' ||
    activateAllRoles !== 0 ||
    !Number.isSafeInteger(connectionIdNum) ||
    connectionIdNum <= 0
  ) {
    throw new Error('E2_GATE_FAILED: Incomplete or non-NONE active/mandatory database role evidence.');
  }

  const [sslRows] = await queryTemplate(conn, 'E2_SSL_STATUS');
  if (!Array.isArray(sslRows) || sslRows.length < 2) {
    throw new Error('E2_GATE_FAILED: Incomplete TLS session status evidence.');
  }
  const ssl = Object.fromEntries(sslRows.map((r) => [r?.Variable_name, r?.Value]));
  if (!ssl.Ssl_cipher || !['TLSv1.2', 'TLSv1.3'].includes(ssl.Ssl_version)) {
    throw new Error('E2_GATE_FAILED: Unauthenticated or weak TLS session rejected.');
  }

  const [grantRows] = await queryTemplate(conn, 'E2_SHOW_GRANTS');
  const grants = assertStrictlyReadOnlyGrants(grantRows, expectedAccount);
  const transportEvidence = typeof conn?.getTransportEvidence === 'function' ? conn.getTransportEvidence() : null;

  return {
    passed: true,
    verifiedAt: new Date().toISOString(),
    connectionId: connectionIdNum,
    version: idRow.version,
    serverUuid: idRow.server_uuid,
    port: idRow.port,
    datadir: idRow.datadir,
    database: idRow.db,
    account: idRow.account,
    sessionTxReadOnly: true,
    effectiveRoles: {
      currentRole: roleRow.current_role,
      mandatoryRoles,
      activateAllRolesOnLogin: activateAllRoles
    },
    sslVersion: ssl.Ssl_version,
    sslCipher: ssl.Ssl_cipher,
    transportEvidence,
    grants
  };
}

export function isCliEntryPoint(argv1 = process.argv[1], currentFilename = __filename) {
  if (!argv1 || !currentFilename) return false;
  const norm = (p) => {
    const resolved = fs.existsSync(p) && typeof fs.realpathSync?.native === 'function'
      ? fs.realpathSync.native(p)
      : path.resolve(p);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(argv1) === norm(currentFilename);
}

/**
 * Creates a mysql2 connection factory whose Connection subclass overrides `startTLS(ready)`
 * to enforce trusted CA + exact leaf cert (`fingerprint256` & `raw`) + `!isSessionReused()`
 * + TLSv1.2+ + endpoint verification BEFORE `mysql2` calls `sendCredentials` (A1).
 */
export function createPreAuthPinnedConnectionFactory({
  ConnectionClass,
  ConnectionConfigClass,
  wrapPromiseConnection
} = {}) {
  return async (driverOpts, tlsContext = {}) => {
    let BaseConn = ConnectionClass;
    let ConfigCtor = ConnectionConfigClass;
    let wrapPromise = wrapPromiseConnection;
    if (!BaseConn || !wrapPromise) {
      const [{ default: mysqlCore }, { PromiseConnection }] = await Promise.all([
        import('mysql2'),
        import('mysql2/promise')
      ]);
      BaseConn = BaseConn || mysqlCore.Connection;
      ConfigCtor = ConfigCtor || mysqlCore.ConnectionConfig;
      wrapPromise = wrapPromise || ((conn) => new PromiseConnection(conn));
    }

    class PreAuthPinnedConnection extends BaseConn {
      startTLS(ready) {
        super.startTLS((tlsErr) => {
          if (tlsErr) {
            try { this.stream?.destroy?.(); } catch {}
            return ready(tlsErr);
          }
          try {
            if (typeof tlsContext?.onPreAuthVerify === 'function') {
              tlsContext.onPreAuthVerify(this.stream);
            } else if (tlsContext?.tls?.verifySocket) {
              tlsContext.tls.verifySocket(this.stream);
            }
            return ready();
          } catch (pinErr) {
            try { this.stream?.destroy?.(pinErr); } catch {}
            return ready(pinErr);
          }
        });
      }
    }

    const config = ConfigCtor ? new ConfigCtor(driverOpts) : BaseConn.createConfig(driverOpts);
    const rawConn = new PreAuthPinnedConnection({ config });
    const promiseConn = wrapPromise(rawConn);
    await new Promise((resolve, reject) => {
      let settled = false;
      rawConn.connect((err) => {
        if (settled) return;
        settled = true;
        if (err) {
          try { rawConn.destroy(); } catch {}
          reject(err);
        } else {
          resolve();
        }
      });
    });
    return promiseConn;
  };
}

/**
 * Wraps a connection factory with an explicit connect/TLS handshake timeout
 * and ensures an unsettled Promise / silent stream close fails fast with cleanup (A4/A5).
 */
export function withGuardedCreateConnection(baseCreateConnection, connectTimeoutMs = 10000) {
  return async (opts, tlsContext) => {
    let timer = null;
    let settled = false;
    let createdConn = null;

    const connPromise = Promise.resolve().then(async () => {
      const c = await baseCreateConnection({ ...opts, connectTimeout: connectTimeoutMs }, tlsContext);
      createdConn = c;
      if (settled) {
        try { c.destroy?.(); } catch {}
        throw new Error('E2_CONNECT_TIMEOUT: Connection opened after connect timeout expired.');
      }
      return c;
    });

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        settled = true;
        try { createdConn?.destroy?.(); } catch {}
        reject(new Error('E2_CONNECT_TIMEOUT: TLS handshake or database connection timed out.'));
      }, connectTimeoutMs);
      timer.unref?.();
    });

    try {
      const conn = await Promise.race([connPromise, timeoutPromise]);
      settled = true;
      return conn;
    } finally {
      settled = true;
      if (timer) clearTimeout(timer);
    }
  };
}

/**
 * Executes Task E2 + E3 + E4 strictly read-only when authorized with live credentials.
 * Uses `openReadonlyAuditConnection` (A2) with immutable reviewed SQL templates exclusively.
 */
export async function runReadOnlyReconciliation({
  password = process.env.MCP_READONLY_DB_PASSWORD,
  createConnection = null,
  outDir = path.join(REPO_ROOT, 'backend/database/research/batch-01-phase2-critical-remediation/fresh-reconciliation'),
  connectTimeoutMs = 10000,
  onProgress = () => {}
} = {}) {
  if (typeof password !== 'string' || !password.trim()) {
    throw new Error(
      'E2_CREDENTIAL_REQUIRED: MCP_READONLY_DB_PASSWORD is not set in the secure temporary environment. Never pass or log plaintext passwords.'
    );
  }

  onProgress('[E2 1/4] Loading pinned TLS CA/leaf certificates and verifying target metadata...');
  const nonSecret = loadPinnedNonSecretEnvConfig();
  for (const key of ['DB_TLS_CA_BASE64', 'DB_TLS_SERVER_CERT_BASE64', 'DB_SERVER_UUID', 'DB_DATA_DIRECTORY']) {
    if (!process.env[key] && nonSecret[key]) {
      process.env[key] = nonSecret[key];
    }
  }

  if ((process.env.DB_SERVER_UUID || '').toLowerCase() !== EXPECTED_TARGET.expectedServerUuid) {
    throw new Error('E2_GATE_FAILED: DB_SERVER_UUID does not match expected live target UUID.');
  }

  onProgress('[E2 2/4] Opening pre-auth leaf-pinned TLSv1.2+ connection to 127.0.0.1:3306/explore_india...');
  const effectiveFactory = createConnection || createPreAuthPinnedConnectionFactory();
  const guardedCreateConn = withGuardedCreateConnection(effectiveFactory, connectTimeoutMs);
  const conn = await openReadonlyAuditConnection(
    {
      environment: EXPECTED_TARGET.environment,
      role: EXPECTED_TARGET.role,
      host: EXPECTED_TARGET.host,
      port: EXPECTED_TARGET.port,
      database: EXPECTED_TARGET.database,
      user: EXPECTED_TARGET.user,
      password,
      serverUuid: EXPECTED_TARGET.expectedServerUuid,
      dataDirectory: EXPECTED_TARGET.expectedDataDirectory
    },
    guardedCreateConn
  );

  try {
    onProgress('[E2 3/4] Running mandatory identity, roles, SESSION READ ONLY, TLS & SHOW GRANTS verification...');
    const e2 = await verifyTaskE2SecurityGate(conn);

    onProgress('[E3 4/4] Reading schema migrations, collations, full preimages, CIMS & generating E4 target plan...');
    const [tableRows] = await queryTemplate(conn, 'E3_SHOW_TABLES');
    const tables = tableRows.map((r) => Object.values(r)[0]);
    const [tableCollations] = await queryTemplate(conn, 'E3_TABLE_COLLATIONS', [EXPECTED_TARGET.database]);
    const [columnCollations] = await queryTemplate(conn, 'E3_COLUMN_COLLATIONS', [EXPECTED_TARGET.database]);
    let migrations = [];
    if (tables.includes('schema_migrations')) {
      const [mRows] = await queryTemplate(conn, 'E3_SCHEMA_MIGRATIONS');
      migrations = mRows.map((r) => r.version);
    }

    const [[wbState]] = await queryTemplate(conn, 'E3_STATES_WB', ['west-bengal']);
    if (!wbState) {
      throw new Error('E3_RECONCILE_FAILED: Target state record not found.');
    }
    const [wbDistricts] = await queryTemplate(conn, 'E3_DISTRICTS_ALL_WB', [wbState.id]);
    const distBySlug = Object.fromEntries(wbDistricts.map((d) => [d.slug, d]));

    const targetDistrictIds = ['kalimpong', 'jalpaiguri', 'alipurduar', 'darjeeling', 'purulia'].map(
      (s) => distBySlug[s]?.id || -1
    );
    const [allPlaceIdentities] = await queryTemplate(conn, 'E3_ALL_PLACE_IDENTITIES');
    const [targetPlaces] = await queryTemplate(conn, 'E3_PLACES_BY_DISTRICTS', targetDistrictIds);
    const [allAccommodations] = await queryTemplate(conn, 'E3_ALL_ACCOMMODATIONS');
    const [globalAccLinks] = await queryTemplate(conn, 'E3_ALL_PLACE_ACCOMMODATIONS_GLOBAL');

    const batchDistrictIds = new Set(['kalimpong', 'jalpaiguri', 'alipurduar'].map((s) => distBySlug[s]?.id));
    const batchPlaceIds = targetPlaces.filter((p) => batchDistrictIds.has(p.district_id)).map((p) => p.id);
    const allTargetPlaceIds = targetPlaces.map((p) => p.id);

    let placeLinks = [];
    let placeSources = [];
    let entityImages = [];
    if (allTargetPlaceIds.length > 0) {
      [placeLinks] = await queryTemplate(conn, 'E3_PLACE_ACCOMMODATIONS_BY_PLACES', [allTargetPlaceIds]);
      [placeSources] = await queryTemplate(conn, 'E3_PLACE_SOURCES_BY_PLACES', [allTargetPlaceIds]);
      [entityImages] = await queryTemplate(conn, 'E3_ENTITY_IMAGES_BY_PLACES', [allTargetPlaceIds]);
    }

    const districtReports = {};
    const plansByDistrict = {};
    for (const dSlug of ['kalimpong', 'jalpaiguri', 'alipurduar']) {
      const distRow = distBySlug[dSlug];
      const loaded = loadManifest(
        path.join(REPO_ROOT, `backend/database/research/batch-01-development/${dSlug}/${dSlug}.development-manifest.json`)
      );
      const validation = validateLoadedDataset(loaded, { legacyCompatibilityMode: false });
      const distPlaces = targetPlaces.filter((p) => p.district_id === distRow.id);
      const distPlaceIdSet = new Set(distPlaces.map((p) => p.id));
      const distAccs = allAccommodations.filter((a) => a.district_id === distRow.id);
      const distPlaceLinks = placeLinks.filter((l) => distPlaceIdSet.has(l.place_id));
      const distPlaceSources = placeSources.filter((s) => distPlaceIdSet.has(s.place_id));
      const distEntityImages = entityImages.filter((e) => distPlaceIdSet.has(e.place_id));

      const rec = reconcileManifestWithDb(
        loaded,
        {
          state: wbState,
          district: distRow,
          districtPlaces: distPlaces,
          allPlaceIdentities,
          districtAccommodations: distAccs,
          allAccIdentities: allAccommodations.map((a) => ({
            id: a.id, source_id: a.source_id, district_id: a.district_id, name: a.name
          }))
        },
        { allowProtectedLegacyIdsInTest: false }
      );

      const matched = rec.destinationResults.filter((r) => r.matchedPlace);
      const netNew = rec.destinationResults.filter((r) => !r.matchedPlace && !r.blocked);
      const blocked = rec.destinationResults.filter((r) => r.blocked);

      const preservedRatings = matched
        .filter((r) => r.matchedPlace.rating_value != null)
        .map((r) => ({
          id: r.matchedPlace.id,
          slug: r.matchedPlace.slug,
          existingRatingValue: normalizeDecimal(r.matchedPlace.rating_value),
          existingRatingSource: r.matchedPlace.rating_source ?? null
        }));

      const accBlocked = (rec.accommodationResults || []).filter((r) => r.blocked);
      const crossDistrictAccLinks = globalAccLinks.filter(
        (l) => distPlaceIdSet.has(l.place_id) && l.accommodation_district_id !== distRow.id
      );

      districtReports[dSlug] = {
        districtId: distRow.id,
        schemaValid: validation.valid,
        existingDbPlacesCount: distPlaces.length,
        existingDbAccCount: distAccs.length,
        existingPlaceLinksCount: distPlaceLinks.length,
        existingPlaceSourcesCount: distPlaceSources.length,
        existingEntityImagesCount: distEntityImages.length,
        crossDistrictAccLinksCount: crossDistrictAccLinks.length,
        matchedCount: matched.length,
        netNewCount: netNew.length,
        blockedCount: blocked.length,
        accBlockedCount: accBlocked.length,
        blockedDetails: blocked.map((b) => ({
          slug: b.destination.slug,
          existingId: b.matchedPlaceId,
          conflicts: b.conflicts
        })),
        accBlockedDetails: accBlocked.map((a) => ({
          sourceId: a.accommodation.sourceId,
          existingId: a.matchedAccId,
          conflicts: a.conflicts
        })),
        fuzzyAdvisories: rec.fuzzyAdvisories,
        preservedRatingsOnMatched: preservedRatings,
        cimsCompatibleCount: loaded.datasets.imageCandidates.filter((c) =>
          evaluateCimsCandidateCompatibility(c, { stateName: 'West Bengal', districtName: dSlug }).compatible
        ).length
      };

      const targetPreimageHash = crypto
        .createHash('sha256')
        .update(canonicalJson({
          distRow,
          distPlaces,
          distAccs,
          distPlaceLinks,
          distPlaceSources,
          distEntityImages
        }))
        .digest('hex');

      plansByDistrict[dSlug] = {
        planSchemaVersion: '1.1.0',
        targetSchema: EXPECTED_TARGET.database,
        targetServerUuid: EXPECTED_TARGET.expectedServerUuid,
        districtSlug: dSlug,
        districtId: distRow.id,
        inputChecksum: loaded.compositeInputChecksum,
        targetPreimageSha256: targetPreimageHash,
        netNewCount: netNew.length,
        matchedCount: matched.length,
        blockedCount: blocked.length,
        accBlockedCount: accBlocked.length,
        crossDistrictAccLinksCount: crossDistrictAccLinks.length,
        batchPlaceLinksCount: distPlaceLinks.filter((l) => batchPlaceIds.includes(l.place_id)).length,
        existingProtectedAnchors: matched.map((m) => ({
          id: m.matchedPlace.id,
          slug: m.destination.slug,
          dbSlug: m.matchedPlace.slug,
          hasLinks: placeLinks.some((l) => l.place_id === m.matchedPlace.id),
          hasSources: placeSources.some((s) => s.place_id === m.matchedPlace.id),
          hasActiveCims: entityImages.some((e) => e.place_id === m.matchedPlace.id && e.is_active)
        }))
      };
    }

    const darjeelingCount = targetPlaces.filter((p) => p.district_id === distBySlug.darjeeling?.id).length;
    const puruliaCount = targetPlaces.filter((p) => p.district_id === distBySlug.purulia?.id).length;
    const distinctCollations = [...new Set(columnCollations.map((c) => c.COLLATION_NAME).filter(Boolean))].sort();
    const globalFingerprintSha256 = crypto
      .createHash('sha256')
      .update(canonicalJson({
        tables,
        migrations,
        tableCollations,
        allPlaceIdentities,
        targetPlaces,
        allAccommodations,
        globalAccLinks,
        placeSources,
        entityImages
      }))
      .digest('hex');

    const report = {
      generatedAt: new Date().toISOString(),
      planSchemaVersion: '1.1.0',
      status: 'TASK_E2_E3_READONLY_RECONCILIATION_COMPLETE',
      e2SecurityVerification: e2,
      schemaInventory: {
        tablesCount: tables.length,
        migrationsApplied: migrations,
        outbox010Present: tables.includes('cache_invalidation_outbox'),
        distinctColumnCollations: distinctCollations,
        tableCollationsCount: tableCollations.length,
        tableCollations
      },
      referenceDistrictParity: {
        darjeelingPlaces: darjeelingCount,
        puruliaPlaces: puruliaCount
      },
      baselineFingerprintSha256: globalFingerprintSha256,
      globalPlaceIdentitiesCount: allPlaceIdentities.length,
      globalAccommodationsCount: allAccommodations.length,
      globalPlaceAccommodationLinksCount: globalAccLinks.length,
      districts: districtReports
    };

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'target-reconciliation-report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(
      path.join(outDir, 'target-specific-integration-plan.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          planSchemaVersion: '1.1.0',
          status: 'TASK_E4_READONLY_TARGET_PLAN_READY_FOR_TASK_F_REVIEW',
          baselineFingerprintSha256: globalFingerprintSha256,
          targetBoundPlanHash: crypto.createHash('sha256').update(canonicalJson(plansByDistrict)).digest('hex'),
          plansByDistrict
        },
        null,
        2
      )
    );

    return report;
  } catch (err) {
    const safePrefix = /^(?:DB_POLICY|DB_TLS_PIN_REJECTED|DB_IDENTITY|E2_GATE_FAILED|E2_CONNECT_TIMEOUT|E2_CREDENTIAL_REQUIRED|READONLY_GUARD|E3_RECONCILE_FAILED):/;
    if (safePrefix.test(err?.message || '')) {
      throw err;
    }
    throw new Error('E3_RECONCILE_FAILED: read-only target reconciliation aborted safely.');
  } finally {
    const endTimer = setTimeout(() => {
      try { conn.destroy(); } catch {}
    }, 2000);
    endTimer.unref?.();
    try {
      await conn.end();
    } catch {
      try { conn.destroy(); } catch {}
    } finally {
      clearTimeout(endTimer);
    }
  }
}

if (isCliEntryPoint()) {
  let cliSettled = false;
  const overallTimeoutMs = 30000;
  const watchdog = setTimeout(() => {
    if (!cliSettled) {
      cliSettled = true;
      console.error('E2_CONNECT_TIMEOUT: Reconciliation exceeded overall timeout.');
      process.exit(1);
    }
  }, overallTimeoutMs);
  watchdog.unref?.();

  process.once('beforeExit', () => {
    if (!cliSettled) {
      cliSettled = true;
      console.error('E2_GATE_FAILED: Event loop drained before TLS reconciliation completed.');
      process.exitCode = 1;
    }
  });

  runReadOnlyReconciliation({
    onProgress: (msg) => console.error(msg)
  })
    .then((res) => {
      cliSettled = true;
      clearTimeout(watchdog);
      console.log(JSON.stringify({ status: res.status, migrations: res.schemaInventory.migrationsApplied }, null, 2));
    })
    .catch((err) => {
      cliSettled = true;
      clearTimeout(watchdog);
      const safePrefix = /^(?:DB_POLICY|DB_TLS_PIN_REJECTED|DB_IDENTITY|E2_GATE_FAILED|E2_CONNECT_TIMEOUT|E2_CREDENTIAL_REQUIRED|READONLY_GUARD|E3_RECONCILE_FAILED):/;
      console.error(safePrefix.test(err?.message || '') ? err.message : 'E3_RECONCILE_FAILED: aborted.');
      process.exitCode = 1;
    });
}
