import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPassportStore,
  PassportConflictError,
  PassportStorageError,
  PassportValidationError,
  VISITS_STORE_NAME
} from '../src/utils/passportStore.js';
import { buildNormalizedVisitRecord } from '../src/utils/passportMetrics.js';

/**
 * Minimal faithful in-memory IndexedDB fake supporting objectStore CRUD,
 * secondary indexes, version upgrades, transaction abort rollback, and
 * injected storage failures.
 */
function createFakeIndexedDB({ failAddAtCount = null, quotaOnWrite = false } = {}) {
  const databases = new Map();
  let writeCount = 0;

  function makeDb(name, version) {
    if (!databases.has(name)) {
      databases.set(name, { version: 0, stores: new Map() });
    }
    const meta = databases.get(name);
    const db = {
      name,
      version: meta.version,
      onversionchange: null,
      objectStoreNames: {
        contains: (n) => meta.stores.has(n)
      },
      createObjectStore(storeName, opts = {}) {
        const s = {
          name: storeName,
          keyPath: opts.keyPath,
          data: new Map(),
          indexes: new Map()
        };
        meta.stores.set(storeName, s);
        return {
          createIndex(idxName, keyPath, idxOpts = {}) {
            s.indexes.set(idxName, { keyPath, unique: Boolean(idxOpts.unique) });
          }
        };
      },
      close() {},
      transaction(storeName) {
        const s = meta.stores.get(storeName);
        if (!s) throw new Error(`Missing store ${storeName}`);
        const snapshot = new Map(Array.from(s.data.entries()).map(([k, v]) => [k, structuredClone(v)]));
        let aborted = false;
        let finished = false;
        let pending = 0;
        const tx = {
          error: null,
          oncomplete: null,
          onabort: null,
          onerror: null,
          abort() {
            if (finished || aborted) return;
            aborted = true;
            finished = true;
            // Roll back all uncommitted mutations in this transaction!
            s.data.clear();
            for (const [k, v] of snapshot.entries()) s.data.set(k, v);
            queueMicrotask(() => tx.onabort?.());
          },
          objectStore() {
            const schedule = (fn) => {
              pending += 1;
              const req = { result: undefined, error: null, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                if (aborted) return;
                try {
                  req.result = fn();
                  req.onsuccess?.();
                } catch (err) {
                  req.error = err;
                  tx.error = err;
                  req.onerror?.();
                  if (!aborted) tx.abort();
                } finally {
                  pending -= 1;
                  if (!aborted && !finished && pending === 0) {
                    finished = true;
                    queueMicrotask(() => tx.oncomplete?.());
                  }
                }
              });
              return req;
            };

            return {
              get: (key) => schedule(() => (s.data.has(key) ? structuredClone(s.data.get(key)) : undefined)),
              getAll: () => schedule(() => Array.from(s.data.values()).map((v) => structuredClone(v))),
              add: (val) =>
                schedule(() => {
                  if (quotaOnWrite) {
                    const e = new Error('Quota exceeded');
                    e.name = 'QuotaExceededError';
                    throw e;
                  }
                  writeCount += 1;
                  if (failAddAtCount !== null && writeCount === failAddAtCount) {
                    throw new Error('Injected write failure');
                  }
                  const k = val[s.keyPath];
                  if (s.data.has(k)) throw new Error('ConstraintError: duplicate key');
                  s.data.set(k, structuredClone(val));
                  return k;
                }),
              put: (val) =>
                schedule(() => {
                  if (quotaOnWrite) {
                    const e = new Error('Quota exceeded');
                    e.name = 'QuotaExceededError';
                    throw e;
                  }
                  const k = val[s.keyPath];
                  s.data.set(k, structuredClone(val));
                  return k;
                }),
              delete: (key) =>
                schedule(() => {
                  s.data.delete(key);
                }),
              index: (idxName) => {
                const idx = s.indexes.get(idxName);
                return {
                  getAll: (matchVal) =>
                    schedule(() =>
                      Array.from(s.data.values())
                        .filter((v) => v[idx.keyPath] === matchVal)
                        .map((v) => structuredClone(v))
                    )
                };
              }
            };
          }
        };
        return tx;
      }
    };
    return { meta, db };
  }

  return {
    open(name, version = 1) {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        const { meta, db } = makeDb(name, version);
        req.result = db;
        if (meta.version < version) {
          meta.version = version;
          db.version = version;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
    _dump(name) {
      const m = databases.get(name);
      return m ? Array.from(m.stores.get(VISITS_STORE_NAME).data.values()) : [];
    }
  };
}

function draftVisit(overrides = {}) {
  return {
    id: '22222222-2222-4222-8222-000000000001',
    placeId: 267,
    visitedOn: '2026-10-12',
    note: 'Sunrise vista',
    snapshotName: 'Ahaldara Viewpoint',
    snapshotSlug: 'ahaldara-viewpoint',
    snapshotCategory: 'Viewpoint',
    snapshotStateId: 28,
    snapshotStateName: 'West Bengal',
    snapshotStateSlug: 'west-bengal',
    snapshotDistrictId: 20,
    snapshotDistrictName: 'Darjeeling',
    snapshotDistrictSlug: 'darjeeling',
    source: 'self_reported',
    ...overrides
  };
}

describe('Travel Passport — IndexedDB Store Adapter', () => {
  test('Initializes schema v1, supports CRUD, preserves repeat visits, and handles UUID idempotency vs conflict', async () => {
    const fakeIdb = createFakeIndexedDB();
    const store = createPassportStore({ indexedDBFactory: fakeIdb });

    const created = await store.createVisit(draftVisit(), { todayIso: '2026-12-31' });
    assert.equal(created.status, 'created');

    // Retrying same UUID + identical content succeeds idempotently (no duplicate row)
    const retry = await store.createVisit(draftVisit(), { todayIso: '2026-12-31' });
    assert.equal(retry.status, 'idempotent');
    assert.equal((await store.getAllVisits()).length, 1);

    // Same UUID + DIFFERENT content rejects with PassportConflictError
    await assert.rejects(
      () => store.createVisit(draftVisit({ note: 'Changed note' }), { todayIso: '2026-12-31' }),
      PassportConflictError
    );

    // Intentional repeat visit uses a fresh UUID and succeeds
    const repeat = await store.createVisit(
      draftVisit({ id: '22222222-2222-4222-8222-000000000002', note: 'Return trip' }),
      { todayIso: '2026-12-31' }
    );
    assert.equal(repeat.status, 'created');
    assert.equal((await store.getVisitsByPlaceId(267)).length, 2);

    // Update preserves UUID & snapshots
    const updated = await store.updateVisit(
      '22222222-2222-4222-8222-000000000001',
      { visitedOn: '2026-10-10', note: 'Updated note' },
      { todayIso: '2026-12-31' }
    );
    assert.equal(updated.id, '22222222-2222-4222-8222-000000000001');
    assert.equal(updated.note, 'Updated note');
    assert.equal(updated.snapshotName, 'Ahaldara Viewpoint');

    // Delete single record leaves repeat visit intact
    await store.deleteVisit('22222222-2222-4222-8222-000000000001');
    assert.equal((await store.getAllVisits()).length, 1);
    assert.equal(await store.getVisitById('22222222-2222-4222-8222-000000000001'), null);

    // Validation failure throws PassportValidationError
    await assert.rejects(
      () => store.createVisit(draftVisit({ id: 'bad-id' }), { todayIso: '2026-12-31' }),
      PassportValidationError
    );

    await store.close();
  });

  test('Rolls back atomic batch import on mid-transaction failure and surfaces unavailable/quota errors', async () => {
    const fakeRollback = createFakeIndexedDB({ failAddAtCount: 2 });
    const storeRollback = createPassportStore({ indexedDBFactory: fakeRollback });

    const r1 = buildNormalizedVisitRecord(draftVisit({ id: '33333333-3333-4333-8333-000000000001' }), { todayIso: '2026-12-31' }).record;
    const r2 = buildNormalizedVisitRecord(draftVisit({ id: '33333333-3333-4333-8333-000000000002' }), { todayIso: '2026-12-31' }).record;

    await assert.rejects(
      () => storeRollback.commitImportRecords([r1, r2], { todayIso: '2026-12-31' }),
      PassportStorageError
    );
    // Atomicity check: r1 must have been rolled back!
    assert.equal((await storeRollback.getAllVisits()).length, 0);
    await storeRollback.close();

    // Unavailable IndexedDB
    const noIdb = createPassportStore({ indexedDBFactory: null });
    await assert.rejects(() => noIdb.getAllVisits(), (e) => e instanceof PassportStorageError && e.code === 'STORAGE_UNAVAILABLE');

    // QuotaExceededError surfaced distinctly
    const quotaStore = createPassportStore({ indexedDBFactory: createFakeIndexedDB({ quotaOnWrite: true }) });
    await assert.rejects(
      () => quotaStore.createVisit(draftVisit(), { todayIso: '2026-12-31' }),
      (e) => e instanceof PassportStorageError && e.code === 'QUOTA_EXCEEDED'
    );
    await quotaStore.close();
  });
});
