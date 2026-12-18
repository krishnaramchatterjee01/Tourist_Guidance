export async function upsertImageWithChangeStatus(conn, imgData, districtName = null, stateName = 'West Bengal') {
  const providerImageId = imgData.pageId ? `Page:${imgData.pageId}` : `File:${imgData.title}.jpg`;
  const cleanTitle = (imgData.title || 'Landmark').substring(0, 255);
  const cleanPhotographer = (imgData.photographer || 'Wikimedia Contributor').replace(/\s+/g, ' ').trim().substring(0, 150);
  const cleanLicense = (imgData.licenseName || 'CC BY-SA 4.0').substring(0, 100);
  const cleanAlt = `${cleanTitle} in ${stateName}`.substring(0, 255);
  const targetThumb = imgData.thumbnailUrl || imgData.displayUrl;
  const targetSourcePageUrl = imgData.sourcePageUrl ?? null;
  const targetAttribution = imgData.attribution ?? null;
  const targetLicenseUrl = imgData.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/';

  let [existing] = await conn.query(
    `SELECT id, provider_image_id, original_url, display_url, thumbnail_url,
            source_page_url, title, photographer_name, license_name,
            license_url, attribution_text, status, review_status, consecutive_failures
     FROM images
     WHERE (provider_name = "wikimedia" AND provider_image_id = ?) OR display_url = ?`,
    [providerImageId, imgData.displayUrl]
  );

  let imgId;
  let changed = false;
  if (existing.length > 0) {
    const row = existing[0];
    imgId = row.id;
    changed = (
      row.provider_image_id !== providerImageId ||
      row.original_url !== imgData.originalUrl ||
      row.display_url !== imgData.displayUrl ||
      (row.thumbnail_url ?? null) !== (targetThumb ?? null) ||
      (row.source_page_url ?? null) !== targetSourcePageUrl ||
      row.title !== cleanTitle ||
      row.photographer_name !== cleanPhotographer ||
      row.license_name !== cleanLicense ||
      (row.license_url ?? null) !== targetLicenseUrl ||
      (row.attribution_text ?? null) !== targetAttribution ||
      row.status !== 'verified' ||
      row.review_status !== 'auto_approved' ||
      Number(row.consecutive_failures) !== 0
    );

    if (changed) {
      await conn.query(
        `UPDATE images SET
          provider_image_id = ?,
          original_url = ?,
          display_url = ?,
          thumbnail_url = ?,
          source_page_url = ?,
          title = ?,
          description = ?,
          alt_text = ?,
          photographer_name = ?,
          license_name = ?,
          license_url = ?,
          attribution_text = ?,
          status = 'verified',
          review_status = 'auto_approved',
          consecutive_failures = 0,
          next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 24 HOUR)
        WHERE id = ?`,
        [
          providerImageId,
          imgData.originalUrl,
          imgData.displayUrl,
          targetThumb,
          targetSourcePageUrl,
          cleanTitle,
          cleanTitle,
          cleanAlt,
          cleanPhotographer,
          cleanLicense,
          targetLicenseUrl,
          targetAttribution,
          imgId
        ]
      );
    }
  } else {
    const [insertRes] = await conn.query(
      `INSERT INTO images (
        provider_name, provider_image_id, original_url, display_url, thumbnail_url,
        source_page_url, title, description, alt_text, photographer_name,
        license_name, license_url, attribution_text, width, height, format,
        state, district, status, review_status, consecutive_failures, next_verification_at
      ) VALUES ('wikimedia', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', 'auto_approved', 0, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 24 HOUR))`,
      [
        providerImageId,
        imgData.originalUrl,
        imgData.displayUrl,
        targetThumb,
        targetSourcePageUrl,
        cleanTitle,
        cleanTitle,
        cleanAlt,
        cleanPhotographer,
        cleanLicense,
        targetLicenseUrl,
        targetAttribution,
        imgData.width || 960,
        imgData.height || 640,
        imgData.mime || 'image/jpeg',
        stateName,
        districtName
      ]
    );
    imgId = insertRes.insertId;
    changed = true;
  }

  return { imageId: imgId, changed, inserted: existing.length === 0 };
}

/**
 * Helper to upsert entity_images mapping without overwriting unchanged active links
 */
export async function upsertEntityImage(conn, { entityType, stateId = null, districtId = null, placeId = null, imageId, role = 'primary' }) {
  const [existing] = await conn.query(
    `SELECT id, image_id, is_active FROM entity_images
     WHERE entity_type = ?
       AND (state_id <=> ?)
       AND (district_id <=> ?)
       AND (place_id <=> ?)
       AND image_role = ?
     ORDER BY is_active DESC, id DESC`,
    [entityType, stateId, districtId, placeId, role]
  );

  if (existing.length > 0) {
    const current = existing[0];
    const needsUpdate = String(current.image_id) !== String(imageId) || !Boolean(current.is_active);
    if (needsUpdate) {
      await conn.query(
        `UPDATE entity_images
            SET is_active = FALSE
          WHERE entity_type = ?
            AND (state_id <=> ?)
            AND (district_id <=> ?)
            AND (place_id <=> ?)
            AND image_role = ?
            AND id <> ?
            AND is_active = TRUE`,
        [entityType, stateId, districtId, placeId, role, current.id]
      );
      await conn.query(
        'UPDATE entity_images SET image_id = ?, is_active = TRUE WHERE id = ?',
        [imageId, current.id]
      );
      return { action: 'updated', mappingId: current.id };
    }
    return { action: 'unchanged', mappingId: current.id };
  } else {
    const [insertRes] = await conn.query(
      `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
       VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
      [entityType, stateId, districtId, placeId, imageId, role]
    );
    return { action: 'added', mappingId: insertRes.insertId };
  }
}

export function verificationChange(image, imageId, verificationType, check) {
  let resultingStatus = image.status;
  let updateSql;
  let updateParams;

  if (check.isAccessible) {
    resultingStatus = 'verified';
    updateSql = `UPDATE images SET
        status = 'verified',
        last_verified_at = CURRENT_TIMESTAMP,
        last_success_at = CURRENT_TIMESTAMP,
        consecutive_failures = 0,
        next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 24 HOUR)
      WHERE id = ?`;
    updateParams = [imageId];
  } else if (check.isRateLimited || check.isTransient) {
    const backoffMinutes = check.isRateLimited ? 30 : 15;
    updateSql = `UPDATE images SET
        last_verified_at = CURRENT_TIMESTAMP,
        next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? MINUTE)
      WHERE id = ?`;
    updateParams = [backoffMinutes, imageId];
  } else {
    const failures = (image.consecutive_failures || 0) + 1;
    const isSsrfBlock = check.status === 403 && String(check.error || '').includes('SSRF');
    resultingStatus = isSsrfBlock || failures >= 3 ? 'broken' : 'temporarily_unavailable';
    updateSql = `UPDATE images SET
        status = ?,
        last_verified_at = CURRENT_TIMESTAMP,
        consecutive_failures = ?,
        next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 2 HOUR)
      WHERE id = ?`;
    updateParams = [resultingStatus, failures, imageId];
  }

  const logParams = [
    imageId,
    verificationType,
    check.status || 0,
    check.isAccessible,
    check.responseTimeMs || 0,
    check.error || null
  ];

  return { resultingStatus, updateSql, updateParams, logParams };
}

export async function promoteImage(promoConn, { entityType, entityId, idField, oldImageId, reason, lockedPrimary, candidateBackup }) {
  if (!['state_id', 'district_id', 'place_id'].includes(idField)) throw new Error('Invalid mapping column');
  // Deactivate broken primary cleanly rather than demoting broken image to backup
  await promoConn.query(
    `UPDATE entity_images SET is_active = FALSE
     WHERE entity_type = ? AND ${idField} = ? AND image_role = 'primary' AND is_active = TRUE`,
    [entityType, entityId]
  );

  if (oldImageId) {
    await promoConn.query(
      `UPDATE images SET status = 'replaced' WHERE id = ? AND status IN ('broken', 'temporarily_unavailable')`,
      [oldImageId]
    );
  }

  await promoConn.query(
    `UPDATE entity_images SET image_role = 'primary' WHERE id = ? AND is_active = TRUE`,
    [candidateBackup.id]
  );

  const resolvedOldImageId = oldImageId || lockedPrimary[0]?.image_id || null;
  if (resolvedOldImageId) {
    await promoConn.query(
      `INSERT INTO image_replacement_history (
        entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by
      ) VALUES (?, ?, ?, ?, ?, 'auto_backup_promoter')`,
      [entityType, entityId, resolvedOldImageId, candidateBackup.image_id, `Promoted backup: ${reason}`]
    );
  }
}

export async function replaceImage(writeConn, { entityType, entityId, idField, oldImageId, reason, lockedPrimary, cand, context, computedConfidence }) {
  if (!['state_id', 'district_id', 'place_id'].includes(idField)) throw new Error('Invalid mapping column');
  const [insertRes] = await writeConn.query(
    `INSERT INTO images (
      provider_name, provider_image_id, original_url, display_url, thumbnail_url,
      source_page_url, title, description, alt_text, photographer_name,
      license_name, license_url, attribution_text, width, height, format,
      country, state, district, geographic_confidence, geographic_evidence,
      status, review_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', 'auto_approved')`,
    [
      cand.providerName || 'wikimedia',
      cand.providerImageId ?? null,
      cand.originalUrl,
      cand.displayUrl,
      cand.thumbnailUrl ?? null,
      cand.sourcePageUrl ?? null,
      cand.title ?? null,
      cand.description ?? null,
      cand.altText ?? null,
      cand.photographerName ?? null,
      cand.licenseName,
      cand.licenseUrl ?? null,
      cand.attributionText ?? null,
      cand.width || null,
      cand.height || null,
      cand.format || null,
      context.country,
      context.stateName || null,
      context.districtName || null,
      computedConfidence,
      `Matched ${context.entityName}${context.stateName ? ` (${context.stateName})` : ''}`
    ]
  );

  const newImageId = insertRes.insertId;

  await writeConn.query(
    `UPDATE entity_images SET is_active = FALSE
     WHERE entity_type = ? AND ${idField} = ? AND image_role = 'primary' AND is_active = TRUE`,
    [entityType, entityId]
  );

  if (oldImageId) {
    await writeConn.query(
      `UPDATE images SET status = 'replaced' WHERE id = ? AND status IN ('broken', 'temporarily_unavailable')`,
      [oldImageId]
    );
  }

  await writeConn.query(
    `INSERT INTO entity_images (
      entity_type, ${idField}, image_id, image_role, is_active
    ) VALUES (?, ?, ?, 'primary', TRUE)`,
    [entityType, entityId, newImageId]
  );

  const resolvedOldImageId = oldImageId || lockedPrimary[0]?.image_id || null;
  if (resolvedOldImageId) {
    await writeConn.query(
      `INSERT INTO image_replacement_history (
        entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by
      ) VALUES (?, ?, ?, ?, ?, 'auto_provider_search')`,
      [
        entityType,
        entityId,
        resolvedOldImageId,
        newImageId,
        `Self-healed (${context.stateName || context.entityName}): ${reason}`
      ]
    );
  }

  return newImageId;
}
