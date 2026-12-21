import { check, dedicated, stage, target } from './session.js';
import { commands, mutate } from './mutations.js';
import { describe, eventsFor, intent, readSet, verifySet } from './evidence.js';
import { exactId, unsignedParameter } from '../consumerAuthority.js';
import { independent, reportConflict } from './reconcile.js';
import { trusted } from './safety.js';
import { clock } from './stream.js';

async function append(conn, op, scopes) {
  const entries = [];
  for (const event of eventsFor(op, scopes)) {
    const [packet] = await conn.execute('INSERT INTO cache_invalidation_outbox ' +
      '(event_id,operation_id,operation_type,target_database,event_digest,contract_version,state_slug,district_slug,payload_json) ' +
      'VALUES (?,?,?,?,?,?,?,?,?)', [event.eventId,event.operationId,op.type,target,event.eventDigest,
      event.contractVersion,event.stateSlug,event.districtSlug,JSON.stringify(event)]);
    check(packet.affectedRows === 1, 'OUTBOX');
    // Do not use driver's numeric insertId, sequence gaps or MAX(id).
    const [rows] = await conn.execute('SELECT CAST(id AS CHAR) oid FROM cache_invalidation_outbox ' +
      'WHERE operation_id=? AND event_id=? FOR SHARE', [event.operationId,event.eventId]);
    check(rows.length === 1, 'OUTBOX');
    entries.push({ event, id:exactId(rows[0].oid) });
  }
  for (const { event, id } of entries) {
    const [packet] = await conn.execute('INSERT INTO cache_invalidation_commits ' +
      '(target_database,outbox_id,operation_id,operation_type,event_id,event_digest,evidence_source,recorded_at) ' +
      "VALUES (?," + unsignedParameter(id) + ",?,?,?,?,'COMMIT',UTC_TIMESTAMP(3))",
      [target,id,event.operationId,op.type,event.eventId,Buffer.from(event.eventDigest,'hex')]);
    check(packet.affectedRows === 1, 'COMMIT_RECORD');
  }
  return verifySet(op, await readSet(conn,op,undefined,true), describe(op,entries));
}

// No raw connection, SQL, transaction hooks or runtime pool in the request.
// The trusted controller must durably preserve the expected descriptor before
// COMMIT, including the compensation artifact when the operation is an apply.
export function producer(policy) {
  const { role, preserve, safety } = policy;
  const artifacts = structuredClone(policy.artifacts);
  const pool = dedicated(policy);
  check(['apply','rollback','images'].includes(role) && typeof preserve === 'function', 'AUTHORITY');
  return async function submit(input, { rollback = false } = {}) {
    const request = structuredClone(input);
    const op = intent(request);
    check(commands[request.kind] === role && typeof rollback === 'boolean', 'AUTHORITY');
    let conn, phase = 'open', proof, duplicate = false;
    try {
      conn = await pool.getConnection();
      phase = 'start';
      await conn.beginTransaction();
      phase = 'preflight';
      const [state] = await conn.execute('SELECT cleanup_enabled,integrity_hold,activation_id,activated_at,' +
        'CAST(membership_version AS CHAR) v,CAST(protected_count AS CHAR) n FROM cache_invalidation_retention_state ' +
        'WHERE target_database=? FOR SHARE', [target]);
      check(state.length === 1 && state[0].integrity_hold === 0 && [0,1].includes(state[0].cleanup_enabled),'STATE');
      // Stream-wide serialization for this bounded verification surface. The
      // dedicated physical session owns this lock until disconnect.
      const [lock] = await conn.execute('SELECT GET_LOCK(?,5) acquired', ['s412.'+target]);
      check(lock.length === 1 && [1, '1'].includes(lock[0].acquired), 'LOCK');
      check(trusted(safety) && state[0].activated_at!==null && exactId(state[0].n),'ADMISSION');
      await safety.admit(state[0],await clock(conn));
      const prior = await readSet(conn,op,undefined,true);
      if (prior.commits.length || prior.live.length || prior.purges.length) {
        duplicate = true;
        proof = verifySet(op, prior);
      } else {
        phase = 'business';
        const result = await stage(conn, tx => mutate(tx, request, artifacts));
        phase = 'evidence';
        proof = await append(conn, op, result.scopes);
        phase = 'preserve';
        const saved = await preserve(structuredClone({ proof, rollbackArtifact:result.rollbackArtifact, session:conn.cid }));
        check(saved === true, 'PRESERVATION');
      }
      if (rollback && !duplicate) {
        phase = 'rollback';
        await conn.rollback();
        return { outcome:'CONFIRMED_ROLLED_BACK', proof, session:conn.cid };
      }
      phase = 'commit';
      await conn.commit();
      return { outcome:'COMMIT_ACKNOWLEDGED', duplicate, proof, session:conn.cid };
    } catch (error) {
      const failure = { phase, session:conn?.cid, proof,
        code:/^(ER_[A-Z_]+|S4_[A-Z_]+)$/.test(error?.code) ? error.code : 'OPERATION_FAILED' };
      if (phase === 'open') return { ...failure, outcome:'CONFIRMED_NOT_EXECUTED' };
      if (!['start','commit','rollback'].includes(phase)) {
        try {
          await conn.rollback();
          if (!duplicate) return { ...failure, outcome:'CONFIRMED_ROLLED_BACK' };
          return { ...failure, outcome:'INTEGRITY_DISCREPANCY', stop:true, cleanupAllowed:false, retryAllowed:false };
        } catch {
          failure.rollbackUnconfirmed = true;
        }
      }
      return { ...failure, outcome:'OUTCOME_UNKNOWN' };
    } finally {
      conn?.destroy();
    }
  };
}

// Composition entry for a controlled run. Local negative conclusions are
// produced only by the transaction owner. Never accept a caller's outcome flag.
export function verifiedProducer(policy, inspect) {
  check(independent(inspect) && typeof policy.recordFailure === 'function', 'VERIFIER');
  const submit = producer(policy);
  const { recordFailure } = policy;
  return async (input, options) => {
    const request = structuredClone(input);
    const local = await submit(request,options);
    const context = { operationId:request.id, targetDatabase:target, request, proof:local.proof, previousSession:local.session };
    if (local.outcome === 'INTEGRITY_DISCREPANCY') {
      return reportConflict(inspect,request.id,local.session,intent(request).content);
    }
    if (local.phase) {
      try {
        check(await recordFailure({ operationId:request.id, phase:local.phase, code:local.code,
          session:local.session, seal:local.proof?.seal }) === true);
      } catch {
        return { ...local, stop:true, retryAllowed:false, diagnosticUnconfirmed:true };
      }
    }
    if (local.outcome === 'COMMIT_ACKNOWLEDGED' || (local.phase === 'commit' && local.proof)) {
      const result = await inspect(context);
      return { ...result, duplicate:local.duplicate, originalFailure:local.phase ? local.code : undefined };
    }
    return { ...local, operationId:request.id, retryAllowed:false };
  };
}
