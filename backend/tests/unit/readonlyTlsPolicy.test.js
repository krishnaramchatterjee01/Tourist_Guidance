import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { registerHooks } from 'node:module';

// Isolate completely from live DB / network / real sockets
const dialAttempts = [];
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'node:net' && context.parentURL.endsWith('/publicDatabaseTls.js')) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export function connect(opts){ return { on(){}, opts }; }'
      };
    }
    if (specifier === 'mysql2/promise') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export default { createConnection(o){ throw new Error("MOCK_DIAL"); } }'
      };
    }
    return next(specifier, context);
  }
});

const {
  LIVE,
  validateConnection,
  runtimeProfile,
  openVerifiedConnection,
  openReadonlyAuditConnection,
  createVerifiedPool,
  identitySql
} = await import('../../src/config/databasePolicy.js');
const { publicDatabaseTls } = await import('../../src/config/publicDatabaseTls.js');
const { assertAllowedTargetDatabaseName } = await import('../../src/ctdms/dbSafety.js');
const {
  EXPECTED_TARGET,
  READONLY_SQL_TEMPLATES,
  SESSION_READ_ONLY_SQL,
  isCliEntryPoint,
  createPreAuthPinnedConnectionFactory,
  withGuardedCreateConnection,
  assertSafeReadOnlySql,
  assertStrictlyReadOnlyGrants,
  verifyTaskE2SecurityGate,
  runReadOnlyReconciliation
} = await import('../../scripts/ctdmsReadOnlyReconcile.js');
hook.deregister();

/**
 * Builds a minimal self-signed CA and leaf X.509v3 certificate chain in memory
 * for purely offline TLS validation & leaf fingerprint pinning tests.
 */
function buildTestCaAndLeaf({ expired = false, caCommonName = 'Test-MySQL-CA', leafCommonName = 'Test-MySQL-Leaf' } = {}) {
  const derLen = (len) => {
    if (len < 128) return Buffer.from([len]);
    const bytes = [];
    for (let n = len; n > 0; n >>= 8) bytes.unshift(n & 0xff);
    return Buffer.from([0x80 | bytes.length, ...bytes]);
  };
  const tag = (t, c) => {
    const b = Buffer.isBuffer(c) ? c : Buffer.concat(c);
    return Buffer.concat([Buffer.from([t]), derLen(b.length), b]);
  };
  const seq = (items) => tag(0x30, items);
  const set = (items) => tag(0x31, items);
  const intBuf = (buf) => tag(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0x00]), buf]) : buf);
  const oid = (s) => {
    const p = s.split('.').map(Number);
    const out = [p[0] * 40 + p[1]];
    for (let i = 2; i < p.length; i += 1) {
      const b = [p[i] & 0x7f];
      for (let v = p[i] >> 7; v > 0; v >>= 7) b.unshift((v & 0x7f) | 0x80);
      out.push(...b);
    }
    return tag(0x06, Buffer.from(out));
  };
  const utc = (d) => {
    const pad = (n) => String(n).padStart(2, '0');
    return tag(0x17, Buffer.from(
      `${pad(d.getUTCFullYear() % 100)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`,
      'ascii'
    ));
  };
  const name = (cn) => seq([set([seq([oid('2.5.4.3'), tag(0x0c, Buffer.from(cn, 'utf8'))])])]);
  const signCert = (tbs, signerKey) => {
    const sig = crypto.sign('sha256', tbs, signerKey);
    return seq([tbs, seq([oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])]), tag(0x03, Buffer.concat([Buffer.from([0x00]), sig]))]);
  };

  const caKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const leafKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const now = Date.now();
  const notBefore = new Date(expired ? now - 7200_000 : now - 3600_000);
  const notAfter = new Date(expired ? now - 3600_000 : now + 86400_000);
  const algId = seq([oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])]);

  const caExt = tag(0xa3, [seq([
    seq([oid('2.5.29.19'), Buffer.from([0x01, 0x01, 0xff]), tag(0x04, seq([Buffer.from([0x01, 0x01, 0xff])]))]), // BasicConstraints CA:TRUE (critical)
    seq([oid('2.5.29.15'), Buffer.from([0x01, 0x01, 0xff]), tag(0x04, tag(0x03, Buffer.from([0x01, 0x06])))]) // KeyUsage keyCertSign+cRLSign
  ])]);
  const caSpki = caKeys.publicKey.export({ type: 'spki', format: 'der' });
  const caTbs = seq([tag(0xa0, [intBuf(Buffer.from([2]))]), intBuf(crypto.randomBytes(8)), algId, name(caCommonName), seq([utc(notBefore), utc(notAfter)]), name(caCommonName), caSpki, caExt]);
  const caDer = signCert(caTbs, caKeys.privateKey);

  const sanVal = seq([tag(0x82, Buffer.from(leafCommonName, 'utf8'))]);
  const leafExt = tag(0xa3, [seq([
    seq([oid('2.5.29.19'), Buffer.from([0x01, 0x01, 0xff]), tag(0x04, seq([]))]), // BasicConstraints CA:FALSE
    seq([oid('2.5.29.17'), tag(0x04, sanVal)])
  ])]);
  const leafSpki = leafKeys.publicKey.export({ type: 'spki', format: 'der' });
  const leafTbs = seq([tag(0xa0, [intBuf(Buffer.from([2]))]), intBuf(crypto.randomBytes(8)), algId, name(caCommonName), seq([utc(notBefore), utc(notAfter)]), name(leafCommonName), leafSpki, leafExt]);
  const leafDer = signCert(leafTbs, caKeys.privateKey);

  return {
    caB64: caDer.toString('base64'),
    leafB64: leafDer.toString('base64'),
    leafCert: new crypto.X509Certificate(leafDer),
    caCert: new crypto.X509Certificate(caDer)
  };
}

const validLiveCertEnv = (t) => {
  // Use clean self-signed test CA & leaf generated purely in-memory via node:crypto? No CA keygen needed without X509 signing API unless we just test missing/malformed & policy isolation here;
  // check missing & malformed certs directly and use existing databasePolicy.test.js's mock verified connection for socket & identity tests.
  const prevCa = process.env.DB_TLS_CA_BASE64;
  const prevLeaf = process.env.DB_TLS_SERVER_CERT_BASE64;
  t.after(() => {
    if (prevCa === undefined) delete process.env.DB_TLS_CA_BASE64;
    else process.env.DB_TLS_CA_BASE64 = prevCa;
    if (prevLeaf === undefined) delete process.env.DB_TLS_SERVER_CERT_BASE64;
    else process.env.DB_TLS_SERVER_CERT_BASE64 = prevLeaf;
  });
};

const baseReadonlyTarget = Object.freeze({
  environment: LIVE,
  role: 'readonly_audit',
  host: '127.0.0.1',
  port: 3306,
  database: 'explore_india',
  user: 'mcp_readonly',
  password: 'synthetic-ephemeral-test-password',
  serverUuid: EXPECTED_TARGET.expectedServerUuid,
  dataDirectory: EXPECTED_TARGET.expectedDataDirectory
});

test('1. readonly_audit role validates strictly for LIVE + mcp_readonly@127.0.0.1:3306/explore_india and is blocked from Express runtimeProfile', () => {
  const validated = validateConnection(baseReadonlyTarget);
  assert.equal(validated.user, 'mcp_readonly');
  assert.equal(validated.role, 'readonly_audit');

  assert.throws(() => validateConnection({ ...baseReadonlyTarget, user: 'explore_api_runtime' }), /DB_POLICY/);
  assert.throws(() => validateConnection({ ...baseReadonlyTarget, host: 'localhost' }), /DB_POLICY/);
  assert.throws(() => validateConnection({ ...baseReadonlyTarget, port: 13306 }), /DB_POLICY/);
  assert.throws(() => validateConnection({ ...baseReadonlyTarget, database: 'mysql' }), /DB_POLICY/);

  // Runtime profiles MUST NEVER accept readonly_audit and must keep public_api / cims_worker intact
  assert.throws(
    () => runtimeProfile('readonly_audit', {
      DB_ENVIRONMENT: LIVE,
      APP_ROLE: 'combined',
      DB_HOST: '127.0.0.1',
      DB_PORT: '3306',
      DB_NAME: 'explore_india',
      DB_USER: 'mcp_readonly',
      DB_PASSWORD: 'x',
      DB_SERVER_UUID: EXPECTED_TARGET.expectedServerUuid,
      DB_DATA_DIRECTORY: EXPECTED_TARGET.expectedDataDirectory
    }),
    /DB_POLICY/
  );
});

test('2. Live readonly_audit cannot use openVerifiedConnection/pool (A2) and fails closed with zero dial attempts when TLS certs are missing/malformed', async (t) => {
  validLiveCertEnv(t);
  let dialed = 0;
  const mockCreate = () => { dialed += 1; throw new Error('SHOULD_NOT_DIAL'); };

  await assert.rejects(openVerifiedConnection(baseReadonlyTarget, mockCreate), /DB_POLICY/);
  assert.throws(
    () => createVerifiedPool(baseReadonlyTarget, mockCreate, {
      connectionLimit: 1, maxIdle: 1, idleTimeout: 1000, queueLimit: 1, connectTimeout: 500
    }, () => {}),
    /DB_POLICY/
  );

  for (const [ca, leaf] of [['', ''], ['not-base64', 'not-base64'], ['QQ==', 'Qg==']]) {
    process.env.DB_TLS_CA_BASE64 = ca;
    process.env.DB_TLS_SERVER_CERT_BASE64 = leaf;
    await assert.rejects(
      openReadonlyAuditConnection(baseReadonlyTarget, mockCreate),
      /certificates required/
    );
  }
  assert.equal(dialed, 0);

  // Caller-controlled bypass options on openReadonlyAuditConnection MUST be rejected
  await assert.rejects(
    openReadonlyAuditConnection(baseReadonlyTarget, { createConnection: mockCreate, allowedTemplates: {} }),
    /DB_POLICY/
  );
  await assert.rejects(
    openReadonlyAuditConnection(baseReadonlyTarget, { createConnection: mockCreate, requirePreAuthVerification: false }),
    /DB_POLICY/
  );
  await assert.rejects(
    openReadonlyAuditConnection(baseReadonlyTarget, { createConnection: mockCreate, sessionInitSql: '' }),
    /DB_POLICY/
  );
});

test('3. Existing public_api & cims_worker runtime profiles and dbSafety.js live write blocks remain intact', () => {
  assert.throws(() => assertAllowedTargetDatabaseName('explore_india'), /CTDMS_SAFETY_BLOCKED/);

  const rt = runtimeProfile('public_api', {
    DB_ENVIRONMENT: LIVE,
    APP_ROLE: 'public_api',
    NODE_ENV: 'development',
    DB_HOST: '127.0.0.1',
    DB_PORT: '3306',
    DB_NAME: 'explore_india',
    DB_USER: 'explore_api_runtime',
    DB_PASSWORD: 'synthetic-password',
    DB_SERVER_UUID: EXPECTED_TARGET.expectedServerUuid,
    DB_DATA_DIRECTORY: EXPECTED_TARGET.expectedDataDirectory
  });
  assert.equal(rt.user, 'explore_api_runtime');

  const cw = runtimeProfile('cims_worker', {
    DB_ENVIRONMENT: LIVE,
    APP_ROLE: 'cims_worker',
    NODE_ENV: 'development',
    CIMS_DB_HOST: '127.0.0.1',
    CIMS_DB_PORT: '3306',
    CIMS_DB_NAME: 'explore_india',
    CIMS_DB_USER: 'explore_cims_admin',
    CIMS_DB_PASSWORD: 'synthetic-password',
    DB_SERVER_UUID: EXPECTED_TARGET.expectedServerUuid,
    DB_DATA_DIRECTORY: EXPECTED_TARGET.expectedDataDirectory
  });
  assert.equal(cw.user, 'explore_cims_admin');
});

test('4. Strict SQL template guard validates registeredTemplateKey BEFORE SESSION READ ONLY (A6) and rejects stacked/arbitrary SQL', () => {
  // Valid registered templates + exact session initializer pass
  assert.equal(assertSafeReadOnlySql(SESSION_READ_ONLY_SQL), SESSION_READ_ONLY_SQL);
  assert.equal(
    assertSafeReadOnlySql(SESSION_READ_ONLY_SQL, { registeredTemplateKey: 'SET_SESSION_READ_ONLY' }),
    SESSION_READ_ONLY_SQL
  );
  // A6: SET SESSION TRANSACTION READ ONLY MUST FAIL if caller claims an unrelated registeredTemplateKey
  assert.throws(
    () => assertSafeReadOnlySql(SESSION_READ_ONLY_SQL, { registeredTemplateKey: 'E3_SHOW_TABLES' }),
    /READONLY_GUARD/
  );
  assert.throws(
    () => assertSafeReadOnlySql(SESSION_READ_ONLY_SQL, { registeredTemplateKey: 'NON_EXISTENT_KEY' }),
    /READONLY_GUARD/
  );
  assert.equal(
    assertSafeReadOnlySql(READONLY_SQL_TEMPLATES.E2_SERVER_IDENTITY, { registeredTemplateKey: 'E2_SERVER_IDENTITY' }),
    READONLY_SQL_TEMPLATES.E2_SERVER_IDENTITY
  );

  const attacks = [
    'SELECT 1',
    'SELECT * FROM tourist_places; DROP TABLE tourist_places',
    'SELECT * FROM tourist_places /* comment */',
    'SELECT * FROM tourist_places /*!50000 DROP */',
    'SELECT * FROM tourist_places -- tail',
    'SELECT * FROM tourist_places # hash',
    "SELECT * FROM tourist_places INTO OUTFILE '/tmp/x'",
    "SELECT * FROM tourist_places INTO DUMPFILE '/tmp/x'",
    'SELECT * FROM tourist_places FOR UPDATE',
    'SELECT * FROM tourist_places LOCK IN SHARE MODE',
    "SELECT GET_LOCK('a', 1)",
    'SELECT SLEEP(10)',
    "SELECT LOAD_FILE('/etc/passwd')",
    'SET SESSION TRANSACTION READ WRITE',
    'SET GLOBAL read_only = 1',
    'UPDATE tourist_places SET name = "x"',
    'DELETE FROM tourist_places',
    'GRANT ALL ON *.* TO mcp_readonly@127.0.0.1',
    'CALL sp_help()'
  ];
  for (const sql of attacks) {
    assert.throws(() => assertSafeReadOnlySql(sql), /READONLY_GUARD/);
  }
});

test('5. Grant guard enforces exact full-line anchored grants (USAGE + SELECT on explore_india.* only) and rejects write/DDL/extra clauses (A3)', () => {
  const ok = assertStrictlyReadOnlyGrants([
    { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
    { Grant: 'GRANT SELECT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1`' }
  ]);
  assert.equal(ok.length, 2);

  assert.throws(() => assertStrictlyReadOnlyGrants([]), /Empty SHOW GRANTS/);
  // Missing USAGE ON *.*
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT SELECT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1`' }
    ]),
    /Missing GRANT USAGE/
  );
  // Trailing extra clauses / malformed grant lines
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1` WITH MAX_QUERIES_PER_HOUR 0' },
      { Grant: 'GRANT SELECT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1`' }
    ]),
    /principal mismatch/
  );
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
      { Grant: 'GRANT SELECT, INSERT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1`' }
    ]),
    /Non-readonly/
  );
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
      { Grant: 'GRANT SELECT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1` WITH GRANT OPTION' }
    ]),
    /GRANT OPTION/
  );
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `explore_api_runtime`@`127.0.0.1`' }
    ]),
    /principal mismatch/
  );
  // Malformed rows and duplicate grant rows MUST fail closed instead of being silently filtered
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
      { a: 'extra', b: 'col' }
    ]),
    /Malformed SHOW GRANTS/
  );
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
      { Grant: 12345 }
    ]),
    /Malformed SHOW GRANTS/
  );
  assert.throws(
    () => assertStrictlyReadOnlyGrants([
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
      { Grant: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
      { Grant: 'GRANT SELECT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1`' }
    ]),
    /Duplicate grant row/
  );
});

test('6. verifyTaskE2SecurityGate enforces SESSION READ ONLY, effective roles (A3), SSL >= TLSv1.2, exact UUID/datadir/version, and fails closed on mismatch', async () => {
  function makeE2Conn({ sslVersion = 'TLSv1.3', sslCipher = 'TLS_AES_256_GCM_SHA384', txRo = 1, currentRole = 'NONE', mandatoryRoles = '', activateAllRoles = 0, version = '8.0.46', uuid = EXPECTED_TARGET.expectedServerUuid, datadir = 'C:\\ProgramData\\MySQL\\MySQL Server 8.0\\Data\\' } = {}) {
    return {
      getTransportEvidence: () => ({ tlsVersion: sslVersion, preAuthPinVerified: true }),
      async initReadOnlySession() { return true; },
      async executeTemplate(key) {
        if (key === 'SET_SESSION_READ_ONLY') {
          return [{ affectedRows: 0 }];
        }
        if (key === 'E2_SERVER_IDENTITY') {
          return [[{
            version, server_uuid: uuid, port: 3306, datadir,
            db: 'explore_india', account: 'mcp_readonly@127.0.0.1', login: 'mcp_readonly@127.0.0.1',
            tx_read_only: txRo, global_read_only: 0, super_read_only: 0
          }]];
        }
        if (key === 'E2_EFFECTIVE_ROLES') {
          return [[{
            current_role: currentRole,
            connection_id: 77,
            mandatory_roles: mandatoryRoles,
            activate_all_roles_on_login: activateAllRoles
          }]];
        }
        if (key === 'E2_SSL_STATUS') {
          return [[
            { Variable_name: 'Ssl_cipher', Value: sslCipher },
            { Variable_name: 'Ssl_version', Value: sslVersion }
          ]];
        }
        if (key === 'E2_SHOW_GRANTS') {
          return [[
            { g: 'GRANT USAGE ON *.* TO `mcp_readonly`@`127.0.0.1`' },
            { g: 'GRANT SELECT ON `explore\\_india`.* TO `mcp_readonly`@`127.0.0.1`' }
          ]];
        }
        throw new Error(`Unexpected template: ${key}`);
      }
    };
  }

  const ok = await verifyTaskE2SecurityGate(makeE2Conn());
  assert.equal(ok.passed, true);
  assert.equal(ok.sslVersion, 'TLSv1.3');
  assert.equal(ok.sessionTxReadOnly, true);
  assert.equal(ok.connectionId, 77);
  assert.equal(ok.effectiveRoles.currentRole, 'NONE');

  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ sslCipher: '', sslVersion: '' })), /Unauthenticated or weak TLS/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ sslVersion: 'TLSv1.1' })), /Unauthenticated or weak TLS/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ uuid: crypto.randomUUID() })), /Server UUID mismatch/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ datadir: 'D:/Wrong/Data' })), /Datadir mismatch/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ version: '8.0.32' })), /Version mismatch/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ txRo: 0 })), /tx_read_only=1/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ currentRole: '`admin`@`%`' })), /role evidence/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ currentRole: '' })), /role evidence/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ mandatoryRoles: '`writer`@`%`' })), /role evidence/);
  await assert.rejects(() => verifyTaskE2SecurityGate(makeE2Conn({ activateAllRoles: 1 })), /role evidence/);
});

test('8. isCliEntryPoint handles Windows case differences and withGuardedCreateConnection times out & cleans up unsettled handshakes without leaking secrets', async (t) => {
  if (process.platform === 'win32') {
    assert.equal(
      isCliEntryPoint(
        'c:/desktop/coding/Tourist_guide 2.0/backend/scripts/ctdmsReadOnlyReconcile.js',
        'C:\\Desktop\\coding\\Tourist_guide 2.0\\backend\\scripts\\ctdmsReadOnlyReconcile.js'
      ),
      true
    );
  }
  assert.equal(isCliEntryPoint('other-script.js', 'C:\\Desktop\\coding\\Tourist_guide 2.0\\backend\\scripts\\ctdmsReadOnlyReconcile.js'), false);

  let destroyedLate = false;
  const hangingFactory = () => new Promise(() => {});
  const guardedTimeout = withGuardedCreateConnection(hangingFactory, 30);
  await assert.rejects(
    guardedTimeout({ host: '127.0.0.1', port: 3306, password: 'super-secret-password-999' }),
    (err) => /E2_CONNECT_TIMEOUT/.test(err.message) && !err.message.includes('super-secret-password-999')
  );

  // Late resolution after timeout triggers destroy() cleanly
  let lateResolve;
  const lateFactory = () => new Promise((r) => { lateResolve = r; });
  const guardedLate = withGuardedCreateConnection(lateFactory, 25);
  await assert.rejects(guardedLate({ host: '127.0.0.1', port: 3306 }), /E2_CONNECT_TIMEOUT/);
  lateResolve({ destroy() { destroyedLate = true; } });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(destroyedLate, true);

  // Progress reporting fires cleanly and credential error never leaks secrets
  const steps = [];
  const prevCa = process.env.DB_TLS_CA_BASE64;
  const prevLeaf = process.env.DB_TLS_SERVER_CERT_BASE64;
  const prevUuid = process.env.DB_SERVER_UUID;
  t.after(() => {
    if (prevCa === undefined) delete process.env.DB_TLS_CA_BASE64;
    else process.env.DB_TLS_CA_BASE64 = prevCa;
    if (prevLeaf === undefined) delete process.env.DB_TLS_SERVER_CERT_BASE64;
    else process.env.DB_TLS_SERVER_CERT_BASE64 = prevLeaf;
    if (prevUuid === undefined) delete process.env.DB_SERVER_UUID;
    else process.env.DB_SERVER_UUID = prevUuid;
  });
  const { caB64, leafB64 } = buildTestCaAndLeaf();
  process.env.DB_TLS_CA_BASE64 = caB64;
  process.env.DB_TLS_SERVER_CERT_BASE64 = leafB64;
  process.env.DB_SERVER_UUID = EXPECTED_TARGET.expectedServerUuid;

  await assert.rejects(
    runReadOnlyReconciliation({
      password: 'do-not-leak-password',
      connectTimeoutMs: 30,
      createConnection: hangingFactory,
      onProgress: (m) => steps.push(m)
    }),
    (err) => /DB_IDENTITY/.test(err.message) && !err.message.includes('do-not-leak-password')
  );
  assert.ok(steps.some((s) => s.includes('[E2 1/4]')));
  assert.ok(steps.some((s) => s.includes('[E2 2/4]')));
});

test('7. publicDatabaseTls verifies trusted CA + leaf fingerprint & raw cert bytes, runs pre-auth checkServerIdentity, and rejects expired/mismatched/resumed/weak TLS', () => {
  const { caB64, leafB64, leafCert } = buildTestCaAndLeaf();
  const { caB64: expCa, leafB64: expLeaf } = buildTestCaAndLeaf({ expired: true });
  const { leafCert: wrongLeaf } = buildTestCaAndLeaf({ leafCommonName: 'Wrong-Leaf' });

  // Expired certificate pair must fail closed before returning TLS options
  assert.throws(
    () => publicDatabaseTls(baseReadonlyTarget, { DB_TLS_CA_BASE64: expCa, DB_TLS_SERVER_CERT_BASE64: expLeaf }),
    /certificates required/
  );

  const tls = publicDatabaseTls(baseReadonlyTarget, { DB_TLS_CA_BASE64: caB64, DB_TLS_SERVER_CERT_BASE64: leafB64 });
  assert.equal(tls.options.ssl.rejectUnauthorized, true);
  assert.equal(tls.options.ssl.verifyIdentity, true);
  assert.equal(tls.options.ssl.minVersion, 'TLSv1.2');
  assert.equal(typeof tls.options.ssl.checkServerIdentity, 'function');

  // Pre-auth checkServerIdentity validates both fingerprint256 and timing-safe raw cert bytes before sendCredentials()
  assert.equal(
    tls.options.ssl.checkServerIdentity(tls.options.host, { fingerprint256: leafCert.fingerprint256, raw: leafCert.raw }),
    undefined
  );
  const pinErr = tls.options.ssl.checkServerIdentity(tls.options.host, {
    fingerprint256: wrongLeaf.fingerprint256,
    raw: wrongLeaf.raw
  });
  assert.match(pinErr?.message || '', /^DB_TLS_PIN_REJECTED:/);

  const makeMockConn = (streamOverrides = {}) => ({
    connection: {
      stream: {
        encrypted: true,
        authorized: true,
        isSessionReused: () => false,
        remoteAddress: '127.0.0.1',
        remotePort: 3306,
        getPeerCertificate: () => ({ fingerprint256: leafCert.fingerprint256, raw: leafCert.raw }),
        getProtocol: () => 'TLSv1.3',
        ...streamOverrides
      }
    }
  });

  assert.doesNotThrow(() => tls.verify(makeMockConn()));

  assert.throws(() => tls.verify(makeMockConn({ encrypted: false })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ authorized: false })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ isSessionReused: () => true })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ getProtocol: () => 'TLSv1.1' })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ getPeerCertificate: () => ({ fingerprint256: wrongLeaf.fingerprint256, raw: wrongLeaf.raw }) })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ getPeerCertificate: () => ({ fingerprint256: leafCert.fingerprint256, raw: Buffer.from('corrupt') }) })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ remotePort: 13306 })), /DB_TLS_PIN_REJECTED/);
  assert.throws(() => tls.verify(makeMockConn({ remoteAddress: '127.0.0.2' })), /DB_TLS_PIN_REJECTED/);
});

test('9. Pre-auth startTLS pinning blocks sendCredentials() on cert mismatch (A1), openReadonlyAuditConnection hides query/execute/tx (A2), and destroy() runs after stalled end() (A4)', async (t) => {
  const prevCa = process.env.DB_TLS_CA_BASE64;
  const prevLeaf = process.env.DB_TLS_SERVER_CERT_BASE64;
  t.after(() => {
    if (prevCa === undefined) delete process.env.DB_TLS_CA_BASE64;
    else process.env.DB_TLS_CA_BASE64 = prevCa;
    if (prevLeaf === undefined) delete process.env.DB_TLS_SERVER_CERT_BASE64;
    else process.env.DB_TLS_SERVER_CERT_BASE64 = prevLeaf;
  });

  const { caB64, leafB64, leafCert } = buildTestCaAndLeaf();
  const { leafCert: wrongLeaf } = buildTestCaAndLeaf({ leafCommonName: 'MITM-Leaf' });
  process.env.DB_TLS_CA_BASE64 = caB64;
  process.env.DB_TLS_SERVER_CERT_BASE64 = leafB64;

  // A1: Fake BaseConnection proves startTLS pinning aborts BEFORE sendCredentials runs when wrong leaf is served
  let sendCredentialsCalled = 0;
  let presentedCert = wrongLeaf;
  class FakeMysqlConnection {
    static createConfig(o) { return o; }
    constructor({ config }) {
      this.config = config;
      this.stream = null;
      this.destroyed = false;
    }
    startTLS(ready) {
      this.stream = {
        encrypted: true,
        authorized: true,
        isSessionReused: () => false,
        remoteAddress: '127.0.0.1',
        remotePort: 3306,
        getProtocol: () => 'TLSv1.3',
        getPeerCertificate: () => ({ fingerprint256: presentedCert.fingerprint256, raw: presentedCert.raw }),
        destroy: () => { this.destroyed = true; }
      };
      ready();
    }
    connect(cb) {
      this.startTLS((err) => {
        if (err) return cb(err);
        sendCredentialsCalled += 1;
        return cb(null);
      });
    }
    destroy() { this.destroyed = true; }
  }

  let destroyedCount = 0;
  const seenQueries = [];
  const wrapPromise = (rawConn) => ({
    connection: rawConn,
    async query(sql) {
      seenQueries.push(sql);
      if (sql === identitySql) {
        return [[{
          serverUuid: EXPECTED_TARGET.expectedServerUuid,
          port: 3306,
          dataDirectory: EXPECTED_TARGET.expectedDataDirectory,
          account: 'mcp_readonly@127.0.0.1',
          login: 'mcp_readonly@127.0.0.1',
          db: 'explore_india'
        }]];
      }
      return [[{ ok: 1 }]];
    },
    async end() {
      throw new Error('STALLED_END_ERROR');
    },
    destroy() {
      destroyedCount += 1;
      rawConn.destroy();
    }
  });

  const factory = createPreAuthPinnedConnectionFactory({
    ConnectionClass: FakeMysqlConnection,
    wrapPromiseConnection: wrapPromise
  });

  await assert.rejects(
    openReadonlyAuditConnection(baseReadonlyTarget, factory),
    /DB_TLS_PIN_REJECTED:/
  );
  assert.equal(sendCredentialsCalled, 0, 'Credentials MUST NEVER be sent on leaf pin mismatch');

  // Switch to valid pinned leaf -> pre-auth succeeds, sends credentials once, auto-inits SESSION READ ONLY, and restricts surface to executeTemplate()
  presentedCert = leafCert;
  const auditConn = await openReadonlyAuditConnection(baseReadonlyTarget, factory);
  assert.equal(sendCredentialsCalled, 1);
  assert.ok(seenQueries.includes(SESSION_READ_ONLY_SQL), 'Mandatory SESSION READ ONLY initialization runs automatically on open');
  assert.equal(auditConn.query, undefined);
  assert.equal(auditConn.execute, undefined);
  assert.equal(auditConn.beginTransaction, undefined);
  assert.equal(auditConn.commit, undefined);
  assert.equal(auditConn.rollback, undefined);
  assert.equal(auditConn.getTransportEvidence().preAuthPinVerified, true);
  assert.equal(auditConn.getTransportEvidence().sessionReadOnlyInitialized, true);
  assert.equal(auditConn.getTransportEvidence().tlsVersion, 'TLSv1.3');
  await assert.rejects(() => auditConn.executeTemplate('UNREGISTERED'), /DB_POLICY/);
  const [resRows] = await auditConn.executeTemplate('E3_SHOW_TABLES');
  assert.deepEqual(resRows, [{ ok: 1 }]);

  // A4: Calling end() fails/stalls on exclusive unpooled connection, yet destroy() MUST still terminate the physical socket!
  await assert.rejects(() => auditConn.end(), /STALLED_END_ERROR/);
  auditConn.destroy();
  auditConn.destroy();
  assert.equal(destroyedCount, 1);

  // A4 pooled lease safety: stale released pooled lease MUST NOT destroy a subsequently reassigned physical pooled socket!
  const { DISPOSABLE } = await import('../../src/config/databasePolicy.js');
  let poolConnDestroyed = 0;
  let poolConnReleased = 0;
  const mockPoolConn = {
    async query(sql) {
      if (sql === identitySql) {
        return [[{
          serverUuid: EXPECTED_TARGET.expectedServerUuid,
          port: 13306,
          dataDirectory: 'c:/synthetic/exploreindia/ctdms-stage04-mysql/data',
          account: 'stage04_reader@127.0.0.1',
          login: 'stage04_reader@localhost',
          db: 'explore_india_stage04_disposable_test'
        }]];
      }
      return [[]];
    },
    release() { poolConnReleased += 1; },
    destroy() { poolConnDestroyed += 1; }
  };
  const dispTarget = {
    environment: DISPOSABLE,
    role: 'public_api',
    user: 'stage04_reader',
    password: 'synthetic-password',
    host: '127.0.0.1',
    port: 13306,
    database: 'explore_india_stage04_disposable_test',
    serverUuid: EXPECTED_TARGET.expectedServerUuid,
    dataDirectory: 'C:/synthetic/ExploreIndia/ctdms-stage04-mysql/data'
  };
  const safePool = createVerifiedPool(
    dispTarget,
    () => ({ getConnection: async () => mockPoolConn }),
    { connectionLimit: 2, maxIdle: 1, idleTimeout: 1000, queueLimit: 2, connectTimeout: 500 },
    () => {}
  );
  const lease1 = await safePool.getConnection();
  lease1.release();
  lease1.destroy(); // Stale released lease MUST be a no-op so reassigned connections stay intact!
  assert.equal(poolConnReleased, 1);
  assert.equal(poolConnDestroyed, 0);

  const lease2 = await safePool.getConnection();
  lease2.destroy(); // Active unreleased lease CAN destroy physical socket!
  assert.equal(poolConnDestroyed, 1);
});
