// Private broker primitives. Only the controlled mTLS adapter supplies the peer.
import { createHash, randomBytes, timingSafeEqual, X509Certificate } from 'node:crypto';
import { TLSSocket } from 'node:tls';
import { verifyHandoffEventIntegrity, ALLOWED_OPERATION_TYPES } from '../ctdms/cacheInvalidationIntegrity.js';

const memberKey = generation => 'target_database=? AND consumer_id=? AND registration_generation=' + unsignedParameter(generation);
const maxId = 18446744073709551615n;
const sha = bytes => createHash('sha256').update(bytes).digest();
const tokenHash = (key, epoch, token) => createHash('sha256')
  .update(JSON.stringify(['s4-owner', ...key, epoch])).update(token).digest();

function requireValid(condition) {
  if (!condition) throw new Error('CTDMS_CONSUMER_AUTHORITY_DENIED');
}

export function exactId(value) {
  requireValid(typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= maxId);
  return value;
}

// MySQL 8.0.46 can coerce a prepared CAST parameter to signed BIGINT
// before the unsigned conversion. Keep the upper half in decimal text
// until conversion. Both expressions bind exactly one validated string.
export function unsignedParameter(id) {
  return BigInt(exactId(id)) > 0x7fffffffffffffffn
    ? 'CAST(CAST(? AS CHAR) AS UNSIGNED)' : 'CAST(? AS UNSIGNED)';
}

function bytes32(hex) {
  requireValid(typeof hex === 'string' && /^[0-9a-f]{64}$/.test(hex));
  return Buffer.from(hex, 'hex');
}

function identity(value) {
  requireValid(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value));
  return value;
}

function peer(socket) {
  requireValid(socket instanceof TLSSocket && !socket.destroyed && socket.authorized === true);
  const raw = socket.getPeerCertificate()?.raw;
  requireValid(Buffer.isBuffer(raw));
  const cert = new X509Certificate(raw);
  requireValid(cert.raw.equals(raw));
  const now = Date.now();
  requireValid(now >= Date.parse(cert.validFrom) && now < Date.parse(cert.validTo));
  return sha(raw);
}

async function readOne(conn, sql, args = []) {
  const [rows] = await conn.execute(sql, args);
  requireValid(rows.length === 1);
  return rows[0];
}

async function change(conn, sql, args) {
  const [result] = await conn.execute(sql, args);
  requireValid(result.affectedRows === 1 && result.warningStatus === 0);
}

async function transaction(pool, target, admin, work) {
  requireValid(typeof target === 'string' && /^[a-zA-Z0-9_]{1,64}$/.test(target));
  const conn = await pool.getConnection();
  let started = false;
  try {
    // The dedicated adapter verifies physical identity and idle status before BEGIN.
    await conn.beginTransaction();
    started = true;
    const session = await readOne(conn, 'SELECT DATABASE() AS db, @@session.time_zone AS tz, ' +
      '@@session.foreign_key_checks AS fk, ' +
      '@@session.unique_checks AS uq, @@session.sql_mode AS modes');
    requireValid(session.db === target && session.tz === '+00:00' &&
      [session.fk, session.uq].every(v => Number(v) === 1) && /STRICT_(ALL|TRANS)_TABLES/.test(session.modes));
    const state = await readOne(conn,
      'SELECT activated_at, integrity_hold, cleanup_enabled, CAST(protected_count AS CHAR) AS members ' +
      'FROM cache_invalidation_retention_state WHERE target_database=? ' + (admin ? 'FOR UPDATE' : 'FOR SHARE'), [target]);
    if (admin) requireValid(state.cleanup_enabled===0 && state.integrity_hold===0);
    else requireValid(state.activated_at && Number(state.integrity_hold) === 0 && exactId(state.members));
    const value = await work(conn);
    started = false;
    await conn.commit();
    conn.release();
    return value;
  } catch (error) {
    try {
      if (started) await conn.rollback();
    } finally { conn.destroy(); }
    throw error;
  }
}

// Separate trusted administrative process and pool. Approval references must be unique per transition.
export function membershipAuthority({ pool, target, administratorFingerprint }) {
  const administrator = bytes32(administratorFingerprint);
  return async function transition(socket, request) {
    const actor = peer(socket);
    requireValid(timingSafeEqual(actor, administrator));
    const { action, reason, approvalRef, consumerId, generation, principalFingerprint } = request;
    const key = [target, identity(consumerId), exactId(generation)];
    const principal = bytes32(principalFingerprint);
    requireValid(!timingSafeEqual(actor, principal) && ['REGISTER', 'REKEY', 'RETIRE'].includes(action));
    identity(approvalRef);
    requireValid(typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 500);
    return transaction(pool, target, true, async conn => {
      if (action === 'REGISTER') {
        const [prior] = await conn.execute(
          'SELECT CAST(registration_generation AS CHAR) AS gen, lifecycle FROM cache_invalidation_consumers ' +
          'WHERE target_database=? AND consumer_id=? ORDER BY registration_generation DESC LIMIT 1 FOR UPDATE',
          [target, consumerId]);
        requireValid(prior.length ? prior[0].lifecycle === 'RETIRED' &&
          BigInt(generation) === BigInt(exactId(prior[0].gen)) + 1n : generation === '1');
        await change(conn, 'INSERT INTO cache_invalidation_consumers ' +
          '(target_database,consumer_id,registration_generation,principal_sha256,registered_at) ' +
          'VALUES (?,?,' + unsignedParameter(generation) + ',?,UTC_TIMESTAMP(3))', [...key, principal]);
      } else if (action === 'REKEY') {
        // Rotate an expired or revoked identity without releasing history. Old ownership is void.
        const previous = bytes32(request.previousFingerprint);
        requireValid(!timingSafeEqual(previous, principal));
        await change(conn, "UPDATE cache_invalidation_consumers SET lifecycle='OFFLINE', principal_sha256=?, " +
          'owner_token_hash=NULL, lease_expires_at=NULL WHERE ' + memberKey(generation) +
          " AND principal_sha256=? AND lifecycle IN ('ACTIVE','REGISTERING','OFFLINE')", [principal, ...key, previous]);
      } else {
        requireValid(request.releaseOutstandingHistory === true);
        await change(conn, "UPDATE cache_invalidation_consumers SET lifecycle='RETIRED', retired_at=UTC_TIMESTAMP(3), " +
          'owner_token_hash=NULL, lease_expires_at=NULL WHERE ' + memberKey(generation) +
          " AND principal_sha256=? AND lifecycle IN ('ACTIVE','REGISTERING','OFFLINE')", [...key, principal]);
      }
      // Only the separate policy owner can pause or re-enable cleanup.
      await change(conn, 'UPDATE cache_invalidation_retention_state SET ' +
        'membership_version=membership_version+1, protected_count=protected_count' +
        ({ REGISTER: '+1', REKEY: '+0', RETIRE: '-1' })[action] + ' WHERE target_database=?', [target]);
      await change(conn, 'INSERT INTO cache_invalidation_membership_audit ' +
        '(target_database,membership_version,consumer_id,registration_generation,principal_sha256,' +
        'action_type,actor_sha256,approval_ref,reason,recorded_at) ' +
        'SELECT target_database,membership_version,?,' + unsignedParameter(generation) + ',?,?,?,?,?,UTC_TIMESTAMP(3) ' +
        'FROM cache_invalidation_retention_state WHERE target_database=?',
        [consumerId, generation, principal, action, actor, approvalRef, reason, target]);
      return { action, consumerId, generation };
    });
  };
}

// The legacy verifier treats missing/non-array lists as empty. Durable
// receipts and commit reconciliation require the actual signed lists.
export function validEvidenceEvent(event) {
  return verifyHandoffEventIntegrity(event).valid &&
    [event.affectedPlaceIds, event.affectedAccommodationIds].every(list =>
      Array.isArray(list) && list.every(id => Number.isSafeInteger(id) && id > 0)) &&
    [event.affectedPlaceSlugs, event.affectedApiResources].every(list =>
      Array.isArray(list) && list.every(s => typeof s === 'string' && s.length > 0));
}

export function validateReceipt(row, target, receipt) {
  const digest = bytes32(receipt.digest);
  const event = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
  requireValid(exactId(row.outbox_id) === exactId(receipt.outboxId) && row.target_database === target &&
    ['pending', 'published', 'acknowledged'].includes(row.delivery_status) &&
    validEvidenceEvent(event) && event.targetDatabase === target &&
    event.contractVersion === row.contract_version && event.eventId === row.event_id && event.eventId === receipt.eventId &&
    event.stateSlug === row.state_slug && event.districtSlug === row.district_slug &&
    event.eventDigest === receipt.digest && row.event_digest === receipt.digest &&
    typeof event.operationId === 'string' && event.operationId.length > 0 &&
    event.operationId === row.operation_id && ALLOWED_OPERATION_TYPES.has(event.operationType) &&
    event.operationType === row.operation_type);
  return digest;
}

async function acknowledge(conn, key, epoch, receipt, verifyLease) {
  const id = exactId(receipt.outboxId);
  const idParam = unsignedParameter(id);
  const eventKey = [key[0], id];
  const row = await readOne(conn, 'SELECT CAST(id AS CHAR) AS outbox_id, event_id, event_digest, ' +
    'operation_id, operation_type, target_database, contract_version, payload_json, delivery_status, state_slug, district_slug ' +
    'FROM cache_invalidation_outbox WHERE CAST(target_database AS BINARY)=? AND id=' + idParam + ' FOR SHARE', eventKey);
  const digest = validateReceipt(row, key[0], receipt);
  const evidence = await readOne(conn, 'SELECT event_id, event_digest, operation_id, operation_type, evidence_source ' +
    'FROM cache_invalidation_commits WHERE target_database=? AND outbox_id=' + idParam + ' FOR SHARE', eventKey);
  requireValid(['COMMIT','BASELINE'].includes(evidence.evidence_source) &&
    evidence.event_id === row.event_id && evidence.operation_id === row.operation_id &&
    evidence.operation_type === row.operation_type && digest.equals(evidence.event_digest));
  const [purged] = await conn.execute('SELECT 1 FROM cache_invalidation_purges ' +
    'WHERE target_database=? AND outbox_id=' + idParam + ' FOR SHARE', eventKey);
  requireValid(!purged.length);
  const [prior] = await conn.execute('SELECT event_digest FROM cache_invalidation_consumer_acks WHERE ' +
    memberKey(key[2]) + ' AND outbox_id=' + idParam + ' FOR SHARE', [...key, id]);
  await verifyLease();
  if (prior.length) {
    requireValid(prior.length === 1 && digest.equals(prior[0].event_digest));
    return { duplicate: true, outboxId: id };
  }
  await change(conn, 'INSERT INTO cache_invalidation_consumer_acks ' +
    '(target_database,consumer_id,registration_generation,outbox_id,event_digest,owner_epoch,acknowledged_at) ' +
    'SELECT target_database,consumer_id,registration_generation,' + idParam + ',?,owner_epoch,UTC_TIMESTAMP(3) ' +
    'FROM cache_invalidation_consumers WHERE ' + memberKey(key[2]) +
    ' AND owner_epoch=' + unsignedParameter(epoch) + ' AND lease_expires_at>UTC_TIMESTAMP(3)', [id, digest, ...key, epoch]);
  return { duplicate: false, outboxId: id };
}

// Only a server-side TLS listener with requestCert and rejectUnauthorized may supply the socket.
// Ownership capability is returned once over that authenticated channel. Never log requests or results.
export function consumerAuthority({ pool, target, leaseSeconds }) {
  requireValid(Number.isSafeInteger(leaseSeconds) && leaseSeconds >= 1 && leaseSeconds <= 86400);
  return async function handle(socket, request) {
    const fingerprint = peer(socket);
    const { action, consumerId, generation, epoch, capability, receipt } = request;
    const key = [target, identity(consumerId), exactId(generation)];
    requireValid(['ACQUIRE', 'HEARTBEAT', 'ACK'].includes(action));
    return transaction(pool, target, false, async conn => {
      const member = await readOne(conn,
        'SELECT CAST(owner_epoch AS CHAR) AS epoch, owner_token_hash FROM cache_invalidation_consumers WHERE ' +
        memberKey(generation) + " AND principal_sha256=? AND lifecycle IN ('REGISTERING','ACTIVE','OFFLINE') FOR UPDATE",
        [...key, fingerprint]);
      if (action === 'ACQUIRE') {
        const token = randomBytes(32);
        const nextEpoch = exactId((BigInt(member.epoch) + 1n).toString());
        await change(conn, "UPDATE cache_invalidation_consumers SET lifecycle='ACTIVE', owner_epoch=owner_epoch+1, " +
          'owner_token_hash=?, last_heartbeat_at=UTC_TIMESTAMP(3), lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL ? SECOND) ' +
          'WHERE ' + memberKey(generation) + ' AND (lease_expires_at IS NULL OR lease_expires_at<=UTC_TIMESTAMP(3))',
          [tokenHash(key, nextEpoch, token), leaseSeconds, ...key]);
        return { epoch: nextEpoch, capability: token.toString('hex'), leaseSeconds };
      }
      requireValid(member.epoch === exactId(epoch) && Buffer.isBuffer(member.owner_token_hash) &&
        member.owner_token_hash.length === 32 &&
        timingSafeEqual(member.owner_token_hash, tokenHash(key, epoch, bytes32(capability))));
      const current = memberKey(generation) + " AND lifecycle='ACTIVE' AND owner_epoch=" +
        unsignedParameter(epoch) + ' AND lease_expires_at>UTC_TIMESTAMP(3)';
      const verifyLease = () => readOne(conn, 'SELECT 1 FROM cache_invalidation_consumers WHERE ' +
        current + ' FOR UPDATE', [...key, epoch]);
      if (action === 'HEARTBEAT') {
        await verifyLease();
        await change(conn, 'UPDATE cache_invalidation_consumers SET last_heartbeat_at=UTC_TIMESTAMP(3), ' +
          'lease_expires_at=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL ? SECOND) WHERE ' + current, [leaseSeconds, ...key, epoch]);
        await verifyLease();
        return { epoch, leaseSeconds };
      }
      return acknowledge(conn, key, epoch, receipt, verifyLease);
    });
  };
}
