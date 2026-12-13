import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from './snapshotBackup.js';

const SENSITIVE_KEY_RE = /(password|passwd|secret|token|authorization|cookie|db_password)/i;

/**
 * Redacts any credential-like fields before emitting structured CTDMS audit records.
 */
export function sanitizeAuditPayload(value) {
  if (Array.isArray(value)) return value.map(sanitizeAuditPayload);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeAuditPayload(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Appends structured audit JSON lines to a persistent file without storing secrets.
 */
export function writeAuditEvent(eventType, details = {}, {
  auditDir = path.join(DEFAULT_ARTIFACT_DIR, 'audit-logs'),
  runId = 'default'
} = {}) {
  fs.mkdirSync(auditDir, { recursive: true });
  const record = {
    timestamp: new Date().toISOString(),
    eventType,
    runId,
    details: sanitizeAuditPayload(details)
  };
  const logFile = path.join(auditDir, `ctdms-audit-${runId}.jsonl`);
  fs.appendFileSync(logFile, `${JSON.stringify(record)}\n`, 'utf8');
  return { logFile, record };
}

export function saveExecutionCheckpoint(filePath, checkpointState) {
  const payload = {
    updatedAt: new Date().toISOString(),
    ...sanitizeAuditPayload(checkpointState)
  };
  writeJsonAtomic(filePath, payload);
  return payload;
}

export default {
  sanitizeAuditPayload,
  writeAuditEvent,
  saveExecutionCheckpoint
};
