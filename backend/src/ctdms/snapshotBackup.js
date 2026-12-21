import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAllowedTargetDatabaseName, verifyConnectionDatabase } from './dbSafety.js';
import { canonicalJson } from './ctdmsRepository.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_ARTIFACT_DIR = path.resolve(
  __dirname,
  '../../database/backups/ctdms-artifacts'
);

let atomicTempSeq = 0;

export function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  atomicTempSeq = (atomicTempSeq + 1) % 1_000_000;
  const nonce = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${atomicTempSeq}.${nonce}.tmp`;
  const serialized = JSON.stringify(payload, null, 2);
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'w');
    fs.writeSync(fd, serialized, null, 'utf8');
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some virtual/tmp filesystems do not support fsync on regular descriptors; close and rename safely.
    }
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, filePath);
    try {
      const dirFd = fs.openSync(path.dirname(filePath), 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // Directory fsync is unsupported on some Windows filesystems; file fsync + atomic rename already completed.
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

/**
 * Verifies a pre-execution SQL backup file exists, is non-empty, and matches optional expected SHA-256.
 */
export function verifyUsableBackupArtifact(backupFilePath, expectedSha256 = null) {
  if (!backupFilePath || !fs.existsSync(backupFilePath)) {
    throw new Error(`CTDMS_BACKUP_ERROR: Pre-apply backup file not found: '${backupFilePath}'.`);
  }
  const buf = fs.readFileSync(backupFilePath);
  if (buf.length < 1024) {
    throw new Error(`CTDMS_BACKUP_ERROR: Pre-apply backup file too small (${buf.length} bytes).`);
  }
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (expectedSha256 && sha256 !== expectedSha256) {
    throw new Error(
      `CTDMS_BACKUP_ERROR: Backup checksum mismatch (actual=${sha256}, expected=${expectedSha256}).`
    );
  }
  return { filePath: backupFilePath, bytes: buf.length, sha256 };
}

/**
 * Captures an exact pre-change JSON row snapshot of affected district, places,
 * accommodations, stay links, source citations, and CIMS primary mappings before any write.
 */
export async function capturePreChangeSnapshot(conn, plan, {
  artifactDir = DEFAULT_ARTIFACT_DIR,
  backupFilePath = null,
  backupSha256 = null
} = {}) {
  const safeDb = assertAllowedTargetDatabaseName(plan.targetDatabase);
  await verifyConnectionDatabase(conn, safeDb);

  const backupMeta = backupFilePath
    ? verifyUsableBackupArtifact(backupFilePath, backupSha256)
    : null;

  const existingPlaceIds = plan.places
    .map((p) => p.existingId)
    .filter((id) => Number.isInteger(id));
  const existingAccIds = plan.accommodations
    .map((a) => a.existingId)
    .filter((id) => Number.isInteger(id));

  const [districtRows] = plan.districtId
    ? await conn.query('SELECT * FROM districts WHERE id = ?', [plan.districtId])
    : [[]];

  let placeRows = [];
  let linkRows = [];
  let sourceRows = [];
  let entityImageRows = [];

  if (existingPlaceIds.length > 0) {
    const ph = existingPlaceIds.map(() => '?').join(', ');
    [placeRows] = await conn.query(
      `SELECT * FROM tourist_places WHERE id IN (${ph}) ORDER BY id ASC`,
      existingPlaceIds
    );
    [linkRows] = await conn.query(
      `SELECT * FROM tourist_place_accommodations WHERE place_id IN (${ph}) ORDER BY id ASC`,
      existingPlaceIds
    );
    [sourceRows] = await conn.query(
      `SELECT * FROM tourist_place_sources WHERE place_id IN (${ph}) ORDER BY id ASC`,
      existingPlaceIds
    );
    [entityImageRows] = await conn.query(
      `SELECT * FROM entity_images WHERE entity_type = 'tourist_place' AND place_id IN (${ph}) ORDER BY id ASC`,
      existingPlaceIds
    );
  }

  let accRows = [];
  if (existingAccIds.length > 0) {
    const ph = existingAccIds.map(() => '?').join(', ');
    [accRows] = await conn.query(
      `SELECT * FROM accommodations WHERE id IN (${ph}) ORDER BY id ASC`,
      existingAccIds
    );
  }

  const snapshotCore = {
    schemaVersion: '1.0.0',
    targetDatabase: safeDb,
    stateSlug: plan.stateSlug,
    districtSlug: plan.districtSlug,
    districtId: plan.districtId,
    planHash: plan.planHash,
    baselineFingerprintSha256: plan.baselineFingerprintSha256,
    backupMeta,
    rows: {
      district: districtRows[0] || null,
      tourist_places: placeRows,
      accommodations: accRows,
      tourist_place_accommodations: linkRows,
      tourist_place_sources: sourceRows,
      entity_images: entityImageRows
    }
  };

  const snapshotSha256 = crypto
    .createHash('sha256')
    .update(canonicalJson(snapshotCore))
    .digest('hex');

  const snapshotArtifact = {
    ...snapshotCore,
    capturedAt: new Date().toISOString(),
    snapshotSha256
  };

  const filePath = path.join(
    artifactDir,
    `${plan.districtSlug}-${plan.planHash.slice(0, 12)}-prechange-snapshot.json`
  );
  writeJsonAtomic(filePath, snapshotArtifact);

  // Read-back readability sanity check
  JSON.parse(fs.readFileSync(filePath, 'utf8'));

  return { filePath, snapshotArtifact, snapshotSha256 };
}

export default {
  DEFAULT_ARTIFACT_DIR,
  writeJsonAtomic,
  verifyUsableBackupArtifact,
  capturePreChangeSnapshot
};
