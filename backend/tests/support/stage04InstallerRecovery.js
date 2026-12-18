// B09 test support only. No environment, connection factory, CLI or SQL executor.
import { check } from '../../database/stage04/historical.js';
import { approved011, safeState } from '../../database/stage04/foundation011.js';
import { compareCopy, historyOf } from '../../database/stage04/recovery.js';
import { stage04History, requireHistoryThrough } from '../../database/stage04/urlEvolution.js';
import { schema } from '../../database/stage04/disposable.js';

const { definitions } = approved011();
export const foundationNames = Object.freeze(definitions.map(ddl => ddl.split(' ')[2]));
export const boundaries = Object.freeze([...foundationNames, 'initialize', 'record']);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

export function expectedInspection(done) {
  check(Number.isInteger(done) && done >= 0 && done <= boundaries.length, 'unknown 011 boundary');
  return {
    phase: done === 0 ? 'absent' : done === 8 ? 'installed' : 'partial',
    count: Math.min(done,6),
    initialized: done >= 7
  };
}

// Validate the next write before forwarding it. Advance only after a successful
// response. A replay, missing write, changed target or fabricated version fails.
export function nextWrite(done, method, sql, args) {
  expectedInspection(done);
  if (done < 6) {
    check(method === 'query' && sql === definitions[done] && args === undefined, 'unexpected DDL');
  } else if (done === 6) {
    check(method === 'execute' && sql === 'INSERT INTO cache_invalidation_retention_state (target_database) VALUES (?)' &&
      same(args,[schema]), 'unexpected initialization');
  } else {
    check(done === 7 && method === 'execute' && sql === 'INSERT INTO schema_migrations (version) VALUES (?)' &&
      same(args,[stage04History[11]]), 'unexpected history write');
  }
  return boundaries[done];
}

export function verifyBoundary(pre, reference, actual, done) {
  const { count, initialized } = expectedInspection(done);
  requireHistoryThrough(historyOf(pre),stage04History[10]);
  requireHistoryThrough(historyOf(reference),stage04History[11]);
  requireHistoryThrough(historyOf(actual),stage04History[done === 8 ? 11 : 10]);
  const expected = { ...pre };
  for (const name of foundationNames.slice(0,count)) {
    expected[name] = { ddl: reference[name].ddl, rows: [] };
  }
  if (initialized) {
    const state = foundationNames[0];
    safeState(actual[state].rows);
    expected[state].rows = reference[state].rows;
  }
  if (done === 8) {
    const last = actual.schema_migrations.rows[11];
    check(last.id === 12 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(last.applied_at), 'invalid native version');
    // Only the new install time is local to this run. Retain all original timestamps.
    expected.schema_migrations = {
      ddl: reference.schema_migrations.ddl,
      rows: [...pre.schema_migrations.rows,{...reference.schema_migrations.rows[11],applied_at:last.applied_at}]
    };
  }
  compareCopy(expected,actual,Object.keys(expected));
}

// Called only after fencing the original session. The fresh inspector's
// classification and the independent snapshot must agree on the exact image.
// This reports state only. It never issues a retry or advances the write cursor.
export function reconcileInstallerWrite(pre,reference,from,inspection,actual) {
  check(Number.isInteger(from) && from>=0 && from<boundaries.length,'invalid pending write');
  if (!inspection || !actual) return 'OUTCOME_UNKNOWN';
  for (const done of [from,from+1]) {
    if (!same(inspection,expectedInspection(done))) continue;
    verifyBoundary(pre,reference,actual,done);
    return done===from ? 'CONFIRMED_NOT_EXECUTED' : 'CONFIRMED_COMPLETED';
  }
  throw new Error('Unexpected installer progress. Stop and reconcile.');
}

// A missing SQL response is never an expected disconnect. The caller must first
// observe the completed write, then sever the verified test session explicitly.
export function interruptionPoint(done, beforeRecord = false) {
  expectedInspection(done);
  check(done > 0 && (!beforeRecord || done === 7), 'invalid cut');
  return Object.freeze({ done, beforeRecord, label: beforeRecord ? 'before-record' : 'after-' + boundaries[done-1] });
}
