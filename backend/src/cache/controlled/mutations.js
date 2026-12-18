import { createHash } from 'node:crypto';
import { canonicalJson } from '../../ctdms/ctdmsRepository.js';
import { applyApprovedPlan } from '../../ctdms/transactionalApplier.js';
import { executeScopedRollback } from '../../ctdms/rollbackGenerator.js';
import { upsertImageWithChangeStatus, upsertEntityImage, verificationChange, promoteImage, replaceImage } from './imageChanges.js';
import { resolveImageOutboxScopes, resolveEntityOutboxScope } from './imageScopes.js';
import { target, check } from './session.js';
import { validateExternalImageUrl } from '../../utils/urlSecurity.js';

export const commands = Object.freeze({
  apply: 'apply', rollback: 'rollback', verify: 'images', collect: 'images', promote: 'images', replace: 'images'
});

const id = n => check(Number.isSafeInteger(n) && n > 0 && n <= 2147483647, 'CATALOG_ID');
const fields = new Map([['state','state_id'],['district','district_id'],['tourist_place','place_id']]);
const confidenceLevels = new Set(['verified_monument','district_headquarters','regional_landscape']);
const present = value => typeof value === 'string' && value.trim().length > 0;
const imageUrl = value => validateExternalImageUrl(value).valid;

async function district(tx, command) {
  id(command.districtId);
  const { scopes } = await resolveEntityOutboxScope(tx, 'district', command.districtId);
  const scope = scopes[0];
  check(scopes.length === 1 && scope.districtId === command.districtId &&
    scope.stateSlug === command.stateSlug && scope.districtSlug === command.districtSlug, 'DISTRICT');
  return scope;
}

// Prepared provider results only. Never perform external work inside the SQL transaction.
async function imageMutation(tx, kind, input) {
  const scopes = [];
  const mapped = async imageId => {
    id(imageId);
    const found = await resolveImageOutboxScopes(tx, imageId, true);
    check(found.scopes.length, 'NO_SCOPE');
    scopes.push(...found.scopes);
  };
  async function entity(type, entityId) {
    id(entityId);
    check(fields.has(type));
    const resolved = await resolveEntityOutboxScope(tx, type, entityId);
    check(resolved.scopes.length === 1, 'NO_SCOPE');
    scopes.push(...resolved.scopes);
  }
  if (kind === 'verify') {
    const { imageId, url, observation, verificationType } = input;
    id(imageId);
    check(typeof observation.isAccessible === 'boolean' && present(url) &&
      ['startup','scheduled','realtime_report','manual'].includes(verificationType));
    const [rows] = await tx.query('SELECT * FROM images WHERE id = ? FOR UPDATE', [imageId]);
    check(rows.length === 1 && rows[0].display_url === url, 'STALE');
    await mapped(imageId);
    const { updateSql, updateParams, logParams } = verificationChange(rows[0], imageId, verificationType, observation);
    await tx.query('INSERT INTO image_verification_logs (image_id,verification_type,http_status,is_accessible,' +
      'response_time_ms,error_message) VALUES (?,?,?,?,?,?)', logParams);
    await tx.query(updateSql, updateParams);
  } else if (kind === 'collect') {
    check(Array.isArray(input.items) && input.items.length && input.items.length <= 128);
    for (const item of input.items) {
      const { entityType, entityId, image, role, districtName, stateName } = item;
      check(imageUrl(image?.displayUrl) && imageUrl(image.originalUrl) &&
        (!image.thumbnailUrl || imageUrl(image.thumbnailUrl)) &&
        (role === undefined || ['primary','hero','backup','gallery'].includes(role)));
      await entity(entityType, entityId);
      const { imageId } = await upsertImageWithChangeStatus(tx, image, districtName, stateName);
      const key = { state:'stateId', district:'districtId', tourist_place:'placeId' }[entityType];
      await upsertEntityImage(tx, { entityType, [key]:entityId, imageId, role });
      await mapped(imageId);
    }
  } else {
    const { entityType, entityId, oldImageId, reason, backupId, candidate, context, confidence } = input;
    await entity(entityType, entityId);
    const idField = fields.get(entityType);
    const sql = 'SELECT ei.id,ei.image_id,i.is_locked,i.status,i.review_status,i.geographic_confidence,i.display_url ' +
      'FROM entity_images ei JOIN images i ON i.id=ei.image_id ' +
      'WHERE ei.entity_type=? AND ei.' + idField + '=? AND ei.image_role=? AND ei.is_active=TRUE FOR UPDATE';
    const [lockedPrimary] = await tx.query(sql, [entityType, entityId, 'primary']);
    check(lockedPrimary.length === 1 && lockedPrimary[0].is_locked === 0 && lockedPrimary[0].image_id === oldImageId, 'STALE');
    await mapped(oldImageId);
    const common = { entityType, entityId, idField, oldImageId, reason, lockedPrimary };
    if (kind === 'promote') {
      const [backups] = await tx.query(sql, [entityType, entityId, 'backup']);
      const candidateBackup = backups.find(b => b.id === backupId && b.status === 'verified');
      check(candidateBackup && candidateBackup.image_id !== oldImageId && candidateBackup.is_locked === 0 &&
        candidateBackup.image_id === input.backupImageId && candidateBackup.display_url === input.verifiedUrl &&
        imageUrl(input.verifiedUrl) && ['auto_approved','manual_approved'].includes(candidateBackup.review_status) &&
        confidenceLevels.has(candidateBackup.geographic_confidence) &&
        !(entityType === 'tourist_place' && candidateBackup.geographic_confidence === 'regional_landscape'), 'STALE');
      await promoteImage(tx, { ...common, candidateBackup });
    } else {
      check(kind === 'replace' && imageUrl(candidate?.displayUrl) && imageUrl(candidate.originalUrl) &&
        (!candidate.thumbnailUrl || imageUrl(candidate.thumbnailUrl)) &&
        present(candidate.licenseName) && present(candidate.photographerName) &&
        (!candidate.width || candidate.width >= 400) && present(context?.country) && present(context.entityName) &&
        confidenceLevels.has(confidence));
      await replaceImage(tx, { ...common, cand:candidate, context, computedConfidence:confidence });
    }
  }
  return { scopes };
}

export async function mutate(tx, { kind, input, id:operationId }, artifacts) {
  if (kind === 'apply') {
    // Approval comes from the controller's independently held manifest, never
    // from the command alone. canApply is derived outside the hashed plan core.
    const plan = input.plan;
    check(artifacts?.approvedPlan === plan.planHash && input.approvalHash === plan.planHash &&
      plan.canApply === true && plan.validationValid === true && plan.hasBlockingConflicts === false &&
      ['rejectedPlaces','blockedPlaces','blockedAccommodations'].every(k => plan.summaryCounts[k] === 0), 'APPROVAL');
    check(input.plan.targetDatabase === target && artifacts?.artifactDir && artifacts.backupFilePath && artifacts.backupSha256 &&
      /^[a-z0-9-]{1,150}$/.test(input.plan.districtSlug) && /^[a-z0-9-]{1,150}$/.test(input.plan.stateSlug) &&
      (!input.plan.districtUpdate || input.plan.districtUpdate.districtId === input.plan.districtId));
    const scope = await district(tx, input.plan);
    for (const item of [...input.plan.places, ...input.plan.accommodations]) {
      check(['ADDED','UPDATED','UNCHANGED'].includes(item.operation), 'PLAN');
      if (item.operation !== 'UNCHANGED') {
        check(item.fields.state_id === scope.stateId && item.fields.district_id === scope.districtId, 'DISTRICT');
      }
    }
    return applyApprovedPlan(tx, { operationId, targetDatabase:target, plan:input.plan,
      manifestPath:artifacts.manifestPath, approvedRoots:artifacts.approvedRoots,
      approvalHash:input.approvalHash, confirmApproval:input.confirmApproval,
      artifactDir:artifacts.artifactDir, backupFilePath:artifacts.backupFilePath, backupSha256:artifacts.backupSha256 });
  }
  if (kind === 'rollback') {
    const { generatedAt, rollbackSha256, ...core } = input.artifact;
    check(core.targetDatabase === target && artifacts?.approvedRollback === rollbackSha256 &&
      createHash('sha256').update(canonicalJson(core)).digest('hex') === rollbackSha256, 'ARTIFACT');
    const scope = await district(tx,core);
    check(core.beforeRows.district?.state_id === scope.stateId && core.beforeRows.district.id === core.districtId, 'DISTRICT');
    if (core.districtAboutUpdated) {
      const [districts] = await tx.query('SELECT id, about_description FROM districts WHERE id = ? FOR UPDATE',[core.districtId]);
      check(districts.length === 1 && districts[0].about_description === core.districtAfterAbout,'STALE');
    }
    return executeScopedRollback(tx, input.artifact, { operationId });
  }
  return imageMutation(tx, kind, input);
}
