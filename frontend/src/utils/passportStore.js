/**
 * Travel Passport — Local-First IndexedDB Storage Adapter.
 *
 * Encapsulates all IndexedDB transactions, versioning, UUID idempotency,
 * conflict detection, atomic batch imports, and storage error normalization
 * behind a clean adapter interface so future server sync could swap underneath
 * without rewriting UI components.
 *
 * Never falls back to localStorage as the primary record store.
 */

import {
  PASSPORT_SCHEMA_VERSION,
  buildNormalizedVisitRecord,
  areVisitContentsEqual,
  buildPassportExportEnvelope,
  parseAndClassifyImportPayload,
  getLocalTodayIso,
  isValidUuidV4
} from './passportMetrics.js';

export const PASSPORT_DB_NAME = 'explore_india_passport';
export const PASSPORT_DB_VERSION = 1;
export const VISITS_STORE_NAME = 'visits';

export class PassportStorageError extends Error {
  constructor(message, code = 'STORAGE_ERROR', cause = null) {
    super(message);
    this.name = 'PassportStorageError';
    this.code = code;
    this.cause = cause;
  }
}

export class PassportConflictError extends Error {
  constructor(message, existing = null) {
    super(message);
    this.name = 'PassportConflictError';
    this.code = 'CONFLICT';
    this.existing = existing;
  }
}

export class PassportValidationError extends Error {
  constructor(message, errors = []) {
    super(message);
    this.name = 'PassportValidationError';
    this.code = 'VALIDATION_ERROR';
    this.errors = errors;
  }
}

function classifyDomError(err, fallbackMsg) {
  const name = err?.name || '';
  if (name === 'QuotaExceededError' || err?.code === 22) {
    return new PassportStorageError(
      'Browser storage is full. Export a backup JSON and free device storage before saving new visits.',
      'QUOTA_EXCEEDED',
      err
    );
  }
  if (name === 'SecurityError' || name === 'InvalidStateError') {
    return new PassportStorageError(
      'Browser storage is blocked or unavailable in this context (for example, restricted private browsing).',
      'STORAGE_UNAVAILABLE',
      err
    );
  }
  return new PassportStorageError(fallbackMsg || err?.message || 'Local storage operation failed.', 'STORAGE_ERROR', err);
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
  });
}

function waitTxComplete(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

/**
 * Creates a Travel Passport IndexedDB store instance. Accepts an injectable
 * `indexedDBFactory` for isolated unit tests in Node.
 */
export function createPassportStore({
  indexedDBFactory = typeof globalThis !== 'undefined' ? globalThis.indexedDB : null,
  dbName = PASSPORT_DB_NAME,
  dbVersion = PASSPORT_DB_VERSION
} = {}) {
  let dbPromise = null;

  function openDb() {
    if (!indexedDBFactory || typeof indexedDBFactory.open !== 'function') {
      return Promise.reject(
        new PassportStorageError(
          'IndexedDB is unavailable in this browser. Travel Passport requires IndexedDB to store visits locally.',
          'STORAGE_UNAVAILABLE'
        )
      );
    }

    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      let openReq;
      try {
        openReq = indexedDBFactory.open(dbName, dbVersion);
      } catch (err) {
        dbPromise = null;
        reject(classifyDomError(err, 'Unable to open local Travel Passport storage.'));
        return;
      }

      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        if (!db.objectStoreNames.contains(VISITS_STORE_NAME)) {
          const store = db.createObjectStore(VISITS_STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_placeId', 'placeId', { unique: false });
          store.createIndex('by_visitedOn', 'visitedOn', { unique: false });
          store.createIndex('by_snapshotStateId', 'snapshotStateId', { unique: false });
          store.createIndex('by_snapshotDistrictId', 'snapshotDistrictId', { unique: false });
        }
      };

      openReq.onsuccess = () => {
        const db = openReq.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      openReq.onerror = () => {
        dbPromise = null;
        reject(classifyDomError(openReq.error, 'Unable to initialize local Travel Passport database.'));
      };

      openReq.onblocked = () => {
        dbPromise = null;
        reject(
          new PassportStorageError(
            'Local storage upgrade is blocked by another open tab. Please close duplicate tabs and retry.',
            'STORAGE_BLOCKED'
          )
        );
      };
    });

    return dbPromise;
  }

  async function close() {
    if (!dbPromise) return;
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      // ignore failed open
    } finally {
      dbPromise = null;
    }
  }

  async function getAllVisits() {
    const db = await openDb();
    try {
      const tx = db.transaction(VISITS_STORE_NAME, 'readonly');
      const store = tx.objectStore(VISITS_STORE_NAME);
      const rows = await reqToPromise(store.getAll());
      await waitTxComplete(tx);
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      throw classifyDomError(err, 'Unable to read saved Passport visits.');
    }
  }

  async function getVisitById(id) {
    if (!isValidUuidV4(id)) return null;
    const db = await openDb();
    try {
      const tx = db.transaction(VISITS_STORE_NAME, 'readonly');
      const store = tx.objectStore(VISITS_STORE_NAME);
      const row = await reqToPromise(store.get(id.trim().toLowerCase()));
      await waitTxComplete(tx);
      return row || null;
    } catch (err) {
      throw classifyDomError(err, 'Unable to read Passport visit.');
    }
  }

  async function getVisitsByPlaceId(placeId) {
    const numericId = Number(placeId);
    if (!Number.isSafeInteger(numericId) || numericId <= 0) return [];
    const db = await openDb();
    try {
      const tx = db.transaction(VISITS_STORE_NAME, 'readonly');
      const store = tx.objectStore(VISITS_STORE_NAME);
      const idx = store.index('by_placeId');
      const rows = await reqToPromise(idx.getAll(numericId));
      await waitTxComplete(tx);
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      throw classifyDomError(err, 'Unable to load visits for this destination.');
    }
  }

  /**
   * Idempotent visit creation (resolves only after transaction completes):
   * - New UUID: inserts new record and returns { status: 'created', record }.
   * - Existing UUID + identical normalized content: returns { status: 'idempotent', record }.
   * - Existing UUID + different content: aborts and throws PassportConflictError.
   */
  async function createVisit(rawInput, { todayIso = getLocalTodayIso() } = {}) {
    const validated = buildNormalizedVisitRecord(rawInput, { todayIso, requireTimestamps: false });
    if (!validated.valid) {
      throw new PassportValidationError(validated.errors[0] || 'Invalid visit record.', validated.errors);
    }
    const candidate = validated.record;
    const db = await openDb();

    return new Promise((resolve, reject) => {
      let outcome = null;
      let conflictErr = null;
      let tx;
      try {
        tx = db.transaction(VISITS_STORE_NAME, 'readwrite');
      } catch (err) {
        reject(classifyDomError(err, 'Unable to start save transaction.'));
        return;
      }

      const store = tx.objectStore(VISITS_STORE_NAME);
      const getReq = store.get(candidate.id);

      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing) {
          const putReq = store.add(candidate);
          putReq.onsuccess = () => {
            outcome = { status: 'created', record: candidate };
          };
          putReq.onerror = () => {
            if (typeof tx.abort === 'function') {
              try { tx.abort(); } catch { /* noop */ }
            }
          };
        } else if (areVisitContentsEqual(existing, candidate)) {
          outcome = { status: 'idempotent', record: existing };
        } else {
          conflictErr = new PassportConflictError(
            'A different visit record with this save ID already exists. Please review and try saving again.',
            existing
          );
          try { tx.abort(); } catch { /* noop */ }
        }
      };

      tx.oncomplete = () => {
        if (outcome) resolve(outcome);
        else reject(new PassportStorageError('Save transaction completed without result.'));
      };
      tx.onabort = () => {
        if (conflictErr) reject(conflictErr);
        else reject(classifyDomError(tx.error, 'Visit save transaction was aborted.'));
      };
      tx.onerror = () => {
        if (conflictErr) reject(conflictErr);
        else reject(classifyDomError(tx.error, 'Unable to save visit locally.'));
      };
    });
  }

  /**
   * Updates permitted fields (`visitedOn`, `note`) on an existing visit while
   * preserving original UUID, canonical placeId, snapshot metadata, and createdAt.
   */
  async function updateVisit(id, updates = {}, { todayIso = getLocalTodayIso() } = {}) {
    if (!isValidUuidV4(id)) {
      throw new PassportValidationError('Invalid visit ID for update.', ['Invalid UUID v4.']);
    }
    const cleanId = id.trim().toLowerCase();
    const db = await openDb();

    return new Promise((resolve, reject) => {
      let updatedRecord = null;
      let domainError = null;
      let tx;
      try {
        tx = db.transaction(VISITS_STORE_NAME, 'readwrite');
      } catch (err) {
        reject(classifyDomError(err, 'Unable to start update transaction.'));
        return;
      }

      const store = tx.objectStore(VISITS_STORE_NAME);
      const getReq = store.get(cleanId);

      getReq.onsuccess = () => {
        const existing = getReq.result;
        if (!existing) {
          domainError = new PassportStorageError('Visit record was not found.', 'NOT_FOUND');
          try { tx.abort(); } catch { /* noop */ }
          return;
        }
        const mergedInput = {
          ...existing,
          visitedOn: updates.visitedOn !== undefined ? updates.visitedOn : existing.visitedOn,
          note: updates.note !== undefined ? updates.note : existing.note,
          id: existing.id,
          placeId: existing.placeId,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString(),
          schemaVersion: PASSPORT_SCHEMA_VERSION
        };
        const validated = buildNormalizedVisitRecord(mergedInput, { todayIso, requireTimestamps: true });
        if (!validated.valid) {
          domainError = new PassportValidationError(validated.errors[0] || 'Invalid update.', validated.errors);
          try { tx.abort(); } catch { /* noop */ }
          return;
        }
        const putReq = store.put(validated.record);
        putReq.onsuccess = () => {
          updatedRecord = validated.record;
        };
      };

      tx.oncomplete = () => {
        if (updatedRecord) resolve(updatedRecord);
        else reject(domainError || new PassportStorageError('Update completed without result.'));
      };
      tx.onabort = () => {
        if (domainError) reject(domainError);
        else reject(classifyDomError(tx.error, 'Visit update transaction was aborted.'));
      };
      tx.onerror = () => {
        if (domainError) reject(domainError);
        else reject(classifyDomError(tx.error, 'Unable to update visit locally.'));
      };
    });
  }

  async function deleteVisit(id) {
    if (!isValidUuidV4(id)) {
      throw new PassportValidationError('Invalid visit ID for deletion.', ['Invalid UUID v4.']);
    }
    const cleanId = id.trim().toLowerCase();
    const db = await openDb();
    try {
      const tx = db.transaction(VISITS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(VISITS_STORE_NAME);
      store.delete(cleanId);
      await waitTxComplete(tx);
      return { deleted: true, id: cleanId };
    } catch (err) {
      throw classifyDomError(err, 'Unable to delete visit locally.');
    }
  }

  async function exportPassportJson() {
    const visits = await getAllVisits();
    return buildPassportExportEnvelope(visits);
  }

  async function previewImportJson(rawText, { byteLength = null, todayIso = getLocalTodayIso() } = {}) {
    const existingVisits = await getAllVisits();
    return parseAndClassifyImportPayload(rawText, existingVisits, { byteLength, todayIso });
  }

  /**
   * Atomically imports eligible new records inside one readwrite transaction.
   * Never deletes or overwrites existing local records. If any unexpected error
   * occurs mid-batch, the transaction aborts and leaves zero partial writes.
   */
  async function commitImportRecords(records = [], { todayIso = getLocalTodayIso() } = {}) {
    if (!Array.isArray(records) || records.length === 0) {
      return { importedCount: 0, skippedCount: 0, conflictCount: 0 };
    }

    const normalizedList = [];
    for (const raw of records) {
      const validated = buildNormalizedVisitRecord(raw, { todayIso, requireTimestamps: true });
      if (!validated.valid) {
        throw new PassportValidationError(validated.errors[0] || 'Import contains invalid visit record.', validated.errors);
      }
      normalizedList.push(validated.record);
    }

    const db = await openDb();
    return new Promise((resolve, reject) => {
      let importedCount = 0;
      let skippedCount = 0;
      let conflictCount = 0;
      let txError = null;
      let tx;
      try {
        tx = db.transaction(VISITS_STORE_NAME, 'readwrite');
      } catch (err) {
        reject(classifyDomError(err, 'Unable to start atomic import transaction.'));
        return;
      }

      const store = tx.objectStore(VISITS_STORE_NAME);
      let idx = 0;

      const processNext = () => {
        if (idx >= normalizedList.length) return;
        const rec = normalizedList[idx++];
        const getReq = store.get(rec.id);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          if (!existing) {
            const addReq = store.add(rec);
            addReq.onsuccess = () => {
              importedCount += 1;
              processNext();
            };
            addReq.onerror = () => {
              txError = classifyDomError(addReq.error, 'Failed to import visit record.');
              try { tx.abort(); } catch { /* noop */ }
            };
          } else if (areVisitContentsEqual(existing, rec)) {
            skippedCount += 1;
            processNext();
          } else {
            conflictCount += 1;
            processNext();
          }
        };
        getReq.onerror = () => {
          txError = classifyDomError(getReq.error, 'Failed checking existing record during import.');
          try { tx.abort(); } catch { /* noop */ }
        };
      };

      processNext();

      tx.oncomplete = () => resolve({ importedCount, skippedCount, conflictCount });
      tx.onabort = () => reject(txError || classifyDomError(tx.error, 'Import transaction aborted; no records were added.'));
      tx.onerror = () => reject(txError || classifyDomError(tx.error, 'Import transaction failed; no records were added.'));
    });
  }

  return {
    openDb,
    close,
    getAllVisits,
    getVisitById,
    getVisitsByPlaceId,
    createVisit,
    updateVisit,
    deleteVisit,
    exportPassportJson,
    previewImportJson,
    commitImportRecords
  };
}

export const passportStore = createPassportStore();
export default passportStore;
