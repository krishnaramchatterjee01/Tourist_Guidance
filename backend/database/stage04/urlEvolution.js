// Offline policy only. No connection factory, executor or automatic migration discovery.
import { createHash } from 'node:crypto';
import { manifest } from '../migrations/controlled/migrationPolicy.js';

export const evolution = Object.freeze({
  version: 'catalog_url_text_v1.sql',
  executionClass: 'B',
  requires: '009_ctdms_admin_fk_integrity.sql',
  gitSha256: '1c1ab148dee1ba7a6e336a3dfb18bc92b81920d896765d723b34e5657c6ff059',
  checkoutSha256: 'a479a5104a2c5533e7f1682647585a2b6c4ad5d48b0661f5a4914e15bd1f5171'
});

function requirePolicy(condition, reason) {
  if (!condition) throw new Error('STAGE04_URL: ' + reason);
}

// schema_migrations.version is the exact filename. Order by id, never version or applied_at.
const versions = manifest.map(entry => entry.version);
requirePolicy(versions.length === 11 && versions[8] === evolution.requires &&
  versions[9] === '010_ctdms_cache_invalidation_outbox.sql' &&
  versions[10] === '011_ctdms_consumer_retention.sql', 'unexpected dependencies');
export const stage04History = Object.freeze([
  ...versions.slice(0, 9), evolution.version, ...versions.slice(9)
]);

export function requireHistoryThrough(history, through) {
  const end = through === null ? 0 : stage04History.indexOf(through) + 1;
  requirePolicy((through === null || end > 0) && Array.isArray(history) && history.length === end &&
    stage04History.slice(0, end).every((version, i) => history[i] === version), 'history mismatch');
}

export function verifyEvolutionBytes(bytes) {
  requirePolicy(Buffer.isBuffer(bytes), 'raw bytes required');
  const digest = createHash('sha256').update(bytes).digest('hex');
  requirePolicy(digest === evolution.gitSha256 || digest === evolution.checkoutSha256, 'digest mismatch');
  return digest;
}

// Ordinals include the ADD ... AFTER clauses of 005. No other image or map URL is in scope.
const ordinals = new Map([
  ['states.image_url', 9],
  ['states.hero_image_url', 10],
  ['districts.image_url', 11],
  ['districts.hero_image_url', 12],
  ['tourist_places.image_url', 20],
  ['collection_items.image_url', 8]
]);

// Project the six rows from INFORMATION_SCHEMA.COLUMNS with the names below.
// The executor separately verifies full schema, dependencies and row fingerprints.
export function classifyUrlColumns(rows) {
  requirePolicy(Array.isArray(rows) && rows.length === ordinals.size, 'expected six columns');
  const remaining = new Map(ordinals);
  const types = new Set();
  for (const row of rows) {
    const key = row.TABLE_NAME + '.' + row.COLUMN_NAME;
    requirePolicy(remaining.has(key) && remaining.get(key) === row.ORDINAL_POSITION &&
      row.IS_NULLABLE === 'YES' && row.COLUMN_DEFAULT === null &&
      row.CHARACTER_SET_NAME === 'utf8mb4' && row.COLLATION_NAME === 'utf8mb4_unicode_ci' &&
      row.COLUMN_KEY === '' && row.EXTRA === '' && row.GENERATION_EXPRESSION === '' &&
      row.COLUMN_COMMENT === '', 'unexpected URL attributes or duplicate column');
    remaining.delete(key);
    types.add(row.COLUMN_TYPE);
  }
  requirePolicy(types.size === 1 && (types.has('varchar(500)') || types.has('text')),
    'partial or unsupported URL shape');
  return types.has('text') ? 'compatible' : 'historical';
}

export function inspectEvolution(bytes, history, rows) {
  const sha256 = verifyEvolutionBytes(bytes);
  const shape = classifyUrlColumns(rows);
  requirePolicy(Array.isArray(history) && history.length >= 9, 'missing history');
  requireHistoryThrough(history, history.at(-1));
  const recorded = history.includes(evolution.version);
  requirePolicy(!recorded || shape === 'compatible', 'recorded evolution disagrees with schema');
  // Untracked TEXT can also mean a crash after DDL. It never establishes execution.
  const action = recorded ? 'already-recorded' :
    shape === 'compatible' ? 'compatible-unrecorded' : 'widen';
  return Object.freeze({ action, sha256 });
}
