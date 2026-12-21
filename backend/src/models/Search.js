import { queryWithTimeout } from '../config/db.js';
import { getSchemaCapabilities, withSchemaRetry } from '../config/schemaCapabilities.js';
import { resolveEntityImageContract } from '../utils/imageContract.js';

export class SearchModel {
  static async search(query, limit = 20) {
    if (!query || typeof query !== 'string') return [];
    const q = query.trim();
    if (q.length < 1) return [];

    const searchPattern = `%${q}%`;
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);

    const results = [];

    // 1. Search States / UTs (CIMS-aware)
    const [states] = await queryWithTimeout(
      `SELECT s.id, s.name, s.slug, s.region_type, s.capital, s.short_description, s.button_url,
              s.image_url AS local_image_url,
              i.id AS online_image_id, i.provider_image_id, i.display_url AS online_image_url,
              COALESCE(i.thumbnail_url, i.display_url) AS online_thumbnail_url,
              i.provider_name AS image_provider, i.photographer_name AS image_photographer,
              i.license_name AS image_license, i.license_url AS image_license_url,
              i.attribution_text AS image_attribution, i.source_page_url AS image_source_url,
              i.status AS image_status,
              ib.id AS backup_online_image_id, ib.display_url AS backup_image_url,
              COALESCE(ib.thumbnail_url, ib.display_url) AS backup_thumbnail_url,
              ib.photographer_name AS backup_image_photographer, ib.license_name AS backup_image_license,
              ib.attribution_text AS backup_image_attribution, ib.source_page_url AS backup_image_source_url
       FROM states s
       LEFT JOIN entity_images ei ON (ei.entity_type = 'state' AND ei.state_id = s.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
       LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
       LEFT JOIN entity_images eib ON (eib.entity_type = 'state' AND eib.state_id = s.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
       LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
       WHERE s.name LIKE ? OR s.capital LIKE ? OR s.description LIKE ?
       ORDER BY CASE WHEN s.name LIKE ? THEN 1 ELSE 2 END, s.display_order ASC
       LIMIT 6`,
      [searchPattern, searchPattern, searchPattern, `${q}%`]
    );

    states.forEach((s) => {
      const imgContract = resolveEntityImageContract(s);
      results.push({
        id: `state-${s.id}`,
        name: s.name,
        type: s.region_type === 'state' ? 'State' : 'Union Territory',
        slug: s.slug,
        subtitle: `Capital: ${s.capital || 'N/A'} • ${s.region_type === 'state' ? 'State Directory' : 'Union Territory'}`,
        url: s.button_url || `/west-bengal.html?state=${s.slug}`,
        image: imgContract.image,
        thumbnailUrl: imgContract.thumbnailUrl,
        backupImage: imgContract.backupImage,
        onlineImageId: imgContract.onlineImageId,
        photographer: imgContract.photographer,
        license: imgContract.license,
        attribution: imgContract.attribution,
        sourcePageUrl: imgContract.sourcePageUrl
      });
    });

    // 2. Search Districts (CIMS-aware)
    const [districts] = await queryWithTimeout(
      `SELECT d.id, d.name, d.slug, d.headquarters, d.tagline, d.short_description,
              d.image_url AS local_image_url, s.name AS state_name, s.slug AS state_slug,
              i.id AS online_image_id, i.provider_image_id, i.display_url AS online_image_url,
              COALESCE(i.thumbnail_url, i.display_url) AS online_thumbnail_url,
              i.provider_name AS image_provider, i.photographer_name AS image_photographer,
              i.license_name AS image_license, i.license_url AS image_license_url,
              i.attribution_text AS image_attribution, i.source_page_url AS image_source_url,
              i.status AS image_status,
              ib.id AS backup_online_image_id, ib.display_url AS backup_image_url,
              COALESCE(ib.thumbnail_url, ib.display_url) AS backup_thumbnail_url,
              ib.photographer_name AS backup_image_photographer, ib.license_name AS backup_image_license,
              ib.attribution_text AS backup_image_attribution, ib.source_page_url AS backup_image_source_url
       FROM districts d
       INNER JOIN states s ON d.state_id = s.id
       LEFT JOIN entity_images ei ON (ei.entity_type = 'district' AND ei.district_id = d.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
       LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
       LEFT JOIN entity_images eib ON (eib.entity_type = 'district' AND eib.district_id = d.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
       LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
       WHERE d.name LIKE ? OR d.headquarters LIKE ? OR d.tagline LIKE ?
       ORDER BY CASE WHEN d.name LIKE ? THEN 1 ELSE 2 END, d.name ASC
       LIMIT 8`,
      [searchPattern, searchPattern, searchPattern, `${q}%`]
    );

    districts.forEach((d) => {
      const imgContract = resolveEntityImageContract(d, { forcePlaceholderFallback: true });
      results.push({
        id: `district-${d.id}`,
        name: d.name,
        type: 'District',
        slug: d.slug,
        stateName: d.state_name,
        stateSlug: d.state_slug,
        subtitle: `District in ${d.state_name} • HQ: ${d.headquarters || d.name}`,
        url: `/district.html?name=${d.slug}&state=${d.state_slug}`,
        image: imgContract.image,
        thumbnailUrl: imgContract.thumbnailUrl,
        backupImage: imgContract.backupImage,
        onlineImageId: imgContract.onlineImageId,
        photographer: imgContract.photographer,
        license: imgContract.license,
        attribution: imgContract.attribution,
        sourcePageUrl: imgContract.sourcePageUrl
      });
    });

    // 3. Search Tourist Places (CIMS-aware)
    let hasRichMetadata = false;
    const [places] = await withSchemaRetry(async () => {
      const { enrichedColumns, hasPublicAccessStatus } = await getSchemaCapabilities();
      hasRichMetadata = Boolean(hasPublicAccessStatus);
      const visibility = enrichedColumns
        ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        : '';
      const richSelectCols = hasPublicAccessStatus
        ? `,
              p.slug AS place_slug,
              d.slug AS district_slug,
              s.slug AS state_slug,
              p.public_access_status,
              p.travel_advisory_status,
              p.physical_accessibility,
              p.publication_status,
              p.map_verification_status,
              p.directions_enabled,
              p.map_query,
              p.map_url`
        : '';
      const richJoins = hasPublicAccessStatus
        ? `LEFT JOIN districts d ON p.district_id = d.id
       LEFT JOIN states s ON p.state_id = s.id`
        : '';
      return queryWithTimeout(
        `SELECT p.id, p.name, p.category, p.location, p.badge, p.description,
              p.image_url AS local_image_url,
              i.id AS online_image_id, i.provider_image_id, i.display_url AS online_image_url,
              COALESCE(i.thumbnail_url, i.display_url) AS online_thumbnail_url,
              i.provider_name AS image_provider, i.photographer_name AS image_photographer,
              i.license_name AS image_license, i.license_url AS image_license_url,
              i.attribution_text AS image_attribution, i.source_page_url AS image_source_url,
              i.status AS image_status,
              ib.id AS backup_online_image_id, ib.display_url AS backup_image_url,
              COALESCE(ib.thumbnail_url, ib.display_url) AS backup_thumbnail_url,
              ib.photographer_name AS backup_image_photographer, ib.license_name AS backup_image_license,
              ib.attribution_text AS backup_image_attribution, ib.source_page_url AS backup_image_source_url
              ${richSelectCols}
       FROM tourist_places p
       ${richJoins}
       LEFT JOIN entity_images ei ON (ei.entity_type = 'tourist_place' AND ei.place_id = p.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
       LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
       LEFT JOIN entity_images eib ON (eib.entity_type = 'tourist_place' AND eib.place_id = p.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
       LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
       WHERE (p.name LIKE ? OR p.location LIKE ? OR p.description LIKE ? OR p.category LIKE ?)${visibility}
       LIMIT 8`,
        [searchPattern, searchPattern, searchPattern, searchPattern]
      );
    });

    places.forEach((p) => {
      const imgContract = resolveEntityImageContract(p);
      const canonicalUrl = p.place_slug && p.district_slug && p.state_slug
        ? `/state/${p.state_slug}/${p.district_slug}/places/${p.place_slug}`
        : (p.place_slug ? `/places/${p.place_slug}` : '/top-places.html');

      const entry = {
        id: `place-${p.id}`,
        name: p.name,
        type: p.badge || p.category || 'Tourist Attraction',
        subtitle: p.location || p.category || 'Scenic Landmark',
        url: canonicalUrl,
        image: imgContract.image,
        thumbnailUrl: imgContract.thumbnailUrl,
        backupImage: imgContract.backupImage,
        onlineImageId: imgContract.onlineImageId,
        photographer: imgContract.photographer,
        license: imgContract.license,
        attribution: imgContract.attribution,
        sourcePageUrl: imgContract.sourcePageUrl
      };

      if (hasRichMetadata) {
        entry.slug = p.place_slug || null;
        entry.districtSlug = p.district_slug || null;
        entry.stateSlug = p.state_slug || null;
        entry.publicationStatus = p.publication_status || 'publishable';
        entry.publicAccessStatus = p.public_access_status || 'unconfirmed';
        entry.travelAdvisoryStatus = p.travel_advisory_status || 'insufficient_info';
        entry.physicalAccessibility = p.physical_accessibility || 'unknown';
        entry.mapVerificationStatus = p.map_verification_status || 'map_search_only';
        entry.directionsEnabled = p.directions_enabled === undefined ? true : Boolean(p.directions_enabled);
      }

      results.push(entry);
    });

    return results.slice(0, safeLimit);
  }
}

export default SearchModel;
