import fs from 'node:fs';
import { writeJsonAtomic } from './snapshotBackup.js';

/**
 * Resumable atomic file checkpoint manager for batch CTDMS operations and background workers.
 * Flushes deterministically at configured intervals (default every 10 records) and supports restart recovery.
 */
export class CheckpointManager {
  constructor(filePath, { flushInterval = 10 } = {}) {
    this.filePath = filePath;
    this.flushInterval = Math.max(1, Number(flushInterval) || 10);
    this.processedSinceFlush = 0;
    this.state = {
      schemaVersion: '1.0.0',
      completedKeys: [],
      failedPermanent: [],
      resultsByKey: {},
      startedAt: new Date().toISOString(),
      updatedAt: null
    };
  }

  load() {
    if (this.filePath && fs.existsSync(this.filePath)) {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        this.state = {
          ...this.state,
          ...parsed,
          completedKeys: Array.isArray(parsed.completedKeys) ? parsed.completedKeys : [],
          failedPermanent: Array.isArray(parsed.failedPermanent) ? parsed.failedPermanent : [],
          resultsByKey: parsed.resultsByKey || {}
        };
      }
    }
    return this.state;
  }

  hasCompleted(key) {
    return Object.prototype.hasOwnProperty.call(this.state.resultsByKey, key);
  }

  recordSuccess(key, result) {
    if (!this.hasCompleted(key)) {
      this.state.completedKeys.push(key);
    }
    this.state.resultsByKey[key] = result;
    this.processedSinceFlush += 1;
    if (this.processedSinceFlush >= this.flushInterval) {
      this.flush();
    }
  }

  recordPermanentFailure(key, errorMessage) {
    if (!this.state.failedPermanent.some((f) => f.key === key)) {
      this.state.failedPermanent.push({ key, error: errorMessage });
    }
    this.processedSinceFlush += 1;
    if (this.processedSinceFlush >= this.flushInterval) {
      this.flush();
    }
  }

  flush() {
    this.state.updatedAt = new Date().toISOString();
    this.processedSinceFlush = 0;
    if (this.filePath) {
      writeJsonAtomic(this.filePath, this.state);
    }
    return this.state;
  }
}

export default CheckpointManager;
