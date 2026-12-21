import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { buildInvalidationHandoffEvent } from '../../ctdms/cacheInvalidationHandoff.js';
import { check, target } from './session.js';
import { exactId, unsignedParameter, validEvidenceEvent } from '../consumerAuthority.js';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    check(Object.getPrototypeOf(value) === Object.prototype && !Object.hasOwn(value, '__proto__'));
    return Object.fromEntries(Object.keys(value).sort().map(k => [k,canonical(value[k])]));
  }
  check(value === null || typeof value === 'boolean' || typeof value === 'string' && value.isWellFormed() ||
    typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)));
  return value;
}
export const hash = v => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const hex = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const types = ['ctdms_apply','ctdms_rollback','cims_mutation'];
const slug = s => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,149}$/.test(s);
const catalogId = v => Number.isSafeInteger(v) && v > 0 && v <= 2147483647;

export function intent(request) {
  const { id, kind } = request;
  check(typeof id === 'string' && /^[a-z0-9][a-z0-9:._-]{0,95}$/.test(id) &&
    Object.keys(request).sort().join() === 'id,input,kind' && request.input && typeof kind === 'string' &&
    ['apply','rollback','verify','collect','promote','replace'].includes(kind), 'REQUEST');
  return { root:'s4.' + hash([target,id]) + '.', content:hash([target,request]),
    type:kind === 'apply' ? types[0] : kind === 'rollback' ? types[1] : types[2] };
}

function normalize(scopes) {
  const groups = new Map();
  for (const s of scopes) {
    const { stateId, stateSlug, districtId = null, districtSlug = null } = s;
    check(catalogId(stateId) && slug(stateSlug) && ((districtId === null && districtSlug === null) ||
      catalogId(districtId) && slug(districtSlug)), 'SCOPE');
    const key = stateSlug + '/' + (districtSlug || '');
    const group = groups.get(key) || { stateId,stateSlug,districtId,districtSlug,
      affectedPlaceIds:[],affectedPlaceSlugs:[],affectedAccommodationIds:[] };
    check(group.stateId === stateId && group.districtId === districtId);
    const ids = s.placeIds ?? [], slugs = s.placeSlugs ?? [], stays = s.accommodationIds ?? [];
    check(ids.every(catalogId) && slugs.every(slug) && stays.every(catalogId), 'SCOPE');
    group.affectedPlaceIds.push(...ids);
    group.affectedPlaceSlugs.push(...slugs);
    group.affectedAccommodationIds.push(...stays);
    groups.set(key, group);
  }
  check(groups.size && groups.size <= 128, 'SCOPE_COUNT');
  return [...groups.keys()].sort().map(k => {
    const g = groups.get(k);
    for (const key of ['affectedPlaceIds','affectedPlaceSlugs','affectedAccommodationIds'])
      g[key] = [...new Set(g[key])].sort(key.endsWith('Ids') ? (a,b) => a-b : undefined);
    return g;
  });
}

// Every member binds the full ordered set. The operation namespace depends only
// on the caller's stable ID, so changing the command cannot escape uniqueness.
export function eventsFor(op, scopes) {
  const ordered = normalize(scopes);
  const planHash = hash([op,ordered]);
  return ordered.map((scope,i) => buildInvalidationHandoffEvent({ ...scope, targetDatabase:target, planHash,
    operationType:op.type, operationId:op.root + String(i).padStart(3,'0') }));
}

export function describe(op, entries) {
  const bindings = entries.map(({ event, id }) => ({ id:exactId(id), digest:event.eventDigest, event:event.eventId }));
  const scopes = entries.map(({ event:e }) => ({
    stateSlug:e.stateSlug, stateId:e.stateId, districtSlug:e.districtSlug, districtId:e.districtId,
    placeIds:e.affectedPlaceIds, placeSlugs:e.affectedPlaceSlugs, accommodationIds:e.affectedAccommodationIds
  }));
  return { ...op, bindings, scopes, seal:hash([op,bindings,scopes]) };
}
export function verifyDescriptor(op, proof) {
  check(proof && proof.root === op.root && proof.content === op.content && proof.type === op.type &&
    Array.isArray(proof.bindings) && proof.bindings.length > 0 && proof.bindings.length <= 128 &&
    proof.seal === hash([op,proof.bindings,proof.scopes]) && new Set(proof.bindings.map(b => exactId(b.id))).size === proof.bindings.length &&
    proof.bindings.every(b => hex(b.digest) && b.event === 'ctdms-inv-' + b.digest.slice(0,16)), 'BINDING');
  const rebuilt = eventsFor(op,proof.scopes);
  check(rebuilt.length === proof.bindings.length &&
    rebuilt.every((e,i) => e.eventDigest === proof.bindings[i].digest), 'MANIFEST');
}

export async function readSet(conn, op, proof, lock = false) {
  if (proof) verifyDescriptor(op, proof);
  const suffix = lock ? ' FOR SHARE' : '';
  const ids = proof?.bindings.map(b => b.id) || [];
  const eventIds = proof?.bindings.map(b => b.event) || [];
  const list = a => a.map(unsignedParameter).join(',');
  const lookup = async (table, id, extra) => {
    const condition = ids.length ? ' OR ' + id + ' IN (' + list(ids) + ') OR event_id IN (' + eventIds.map(() => '?').join(',') + ')' : '';
    const [rows] = await conn.execute('SELECT CAST(' + id + ' AS CHAR) oid, operation_id, operation_type, event_id, ' +
      'target_database, event_digest, ' + extra + ' FROM cache_invalidation_' + table +
      ' WHERE operation_id LIKE ?' + condition + ' ORDER BY operation_id LIMIT 129' + suffix, [op.root + '%', ...ids, ...eventIds]);
    return rows;
  };
  const live = await lookup('outbox','id','contract_version,state_slug,district_slug,payload_json');
  const commits = await lookup('commits','outbox_id','evidence_source');
  const all = [...new Set([...ids,...commits.map(r => r.oid),...live.map(r => r.oid)])];
  const purges = all.length ? (await conn.execute('SELECT CAST(outbox_id AS CHAR) oid, target_database,event_digest,' +
    'CAST(membership_version AS CHAR) version,authorization_ref,purged_at FROM cache_invalidation_purges WHERE outbox_id IN (' +
    list(all) + ')' + suffix, all))[0] : [];
  return { live,commits,purges };
}

export function verifySet(op, { live,commits,purges }, expected, authorized = () => false) {
  check(commits.length > 0 && commits.length <= 128 && live.length + purges.length === commits.length, 'COUNT');
  const scopes = [];
  const events = new Map();
  for (const row of live) {
    const event = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
    check(validEvidenceEvent(event) && event.targetDatabase === target && row.target_database === target &&
      row.event_id === event.eventId && row.operation_id === event.operationId && row.operation_type === op.type &&
      event.operationType === op.type && row.event_digest === event.eventDigest && row.contract_version === event.contractVersion &&
      row.state_slug === event.stateSlug && row.district_slug === event.districtSlug && !events.has(row.oid), 'EVENT');
    events.set(exactId(row.oid),event);
    scopes.push({ ...event, placeIds:event.affectedPlaceIds, placeSlugs:event.affectedPlaceSlugs,
      accommodationIds:event.affectedAccommodationIds });
  }
  if (!purges.length) {
    const rebuilt = eventsFor(op, scopes);
    check(rebuilt.length === live.length && live.every((r,i) => rebuilt[i].eventDigest === r.event_digest), 'CONTENT');
    const actual = describe(op,live.map(r => ({ id:r.oid,event:events.get(r.oid) })));
    check(!expected || isDeepStrictEqual(actual,expected), 'CONFLICT');
    expected = actual;
  }
  verifyDescriptor(op, expected);
  check(expected.bindings.length === commits.length, 'INCOMPLETE');
  commits.forEach((r,i) => {
    const b = expected.bindings[i];
    const operation = op.root + String(i).padStart(3,'0');
    check(r.oid === b.id && Buffer.from(target).equals(r.target_database) && r.operation_id === operation &&
      r.operation_type === op.type && r.event_id === b.event && r.evidence_source === 'COMMIT' &&
      Buffer.from(b.digest,'hex').equals(r.event_digest), 'LEDGER');
    const e = events.get(b.id);
    const purge = purges.find(p => p.oid === b.id);
    check(Boolean(e) !== Boolean(purge), 'DISPOSITION');
    if (e) check(e.operationId === operation && e.eventDigest === b.digest && e.eventId === b.event, 'LIVE');
    else check(Buffer.from(target).equals(purge.target_database) && r.event_digest.equals(purge.event_digest) &&
      exactId(purge.version) && purge.authorization_ref?.length && purge.purged_at && authorized(purge, b) === true, 'PURGE');
  });
  return expected;
}
