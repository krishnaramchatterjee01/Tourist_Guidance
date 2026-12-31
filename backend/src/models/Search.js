import { queryWithTimeout } from '../config/db.js';
import { getSchemaCapabilities, withSchemaRetry } from '../config/schemaCapabilities.js';
import { resolveEntityImageContract } from '../utils/imageContract.js';

/**
 * Deterministic code-side canonical search alias registry (Phase 2 — Option A hierarchy).
 * Maps verified destination aliases strictly onto existing States/UTs and Districts
 * without creating any new database table or Hub entity.
 */
export const SEARCH_ALIAS_RULES = Object.freeze([
  Object.freeze({
    id: 'udaipur',
    terms: Object.freeze(['udaipur', 'city of lakes']),
    stateSlugs: Object.freeze(['rajasthan']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'rajasthan', districtSlug: 'udaipur', url: '/state/rajasthan/udaipur', label: 'Udaipur', subtitle: 'District in Rajasthan • City of Lakes' })
    ]),
    excludeDistrictSlugs: Object.freeze(['chhota-udaipur']),
    districtFirst: true
  }),
  Object.freeze({
    id: 'rishikesh',
    terms: Object.freeze(['rishikesh', 'yoga capital']),
    stateSlugs: Object.freeze(['uttarakhand']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'uttarakhand', districtSlug: 'dehradun', url: '/state/uttarakhand/dehradun/places?search=rishikesh', label: 'Rishikesh (Dehradun)', subtitle: 'West bank (Triveni Ghat, Bharat Mandir) • Dehradun District, Uttarakhand' }),
      Object.freeze({ stateSlug: 'uttarakhand', districtSlug: 'tehri-garhwal', url: '/state/uttarakhand/tehri-garhwal/places?search=rishikesh', label: 'Rishikesh (Tehri Garhwal)', subtitle: 'Tapovan, Kunjapuri & Neer Garh • Tehri Garhwal District, Uttarakhand' }),
      Object.freeze({ stateSlug: 'uttarakhand', districtSlug: 'pauri-garhwal', url: '/state/uttarakhand/pauri-garhwal/places?search=rishikesh', label: 'Rishikesh (Pauri Garhwal)', subtitle: 'East bank (Swarg Ashram, Beatles Ashram) • Pauri Garhwal District, Uttarakhand' })
    ]),
    districtFirst: true
  }),
  Object.freeze({
    id: 'hampi',
    terms: Object.freeze(['hampi', 'vijayanagara ruins']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'karnataka', districtSlug: 'vijayanagara', url: '/state/karnataka/vijayanagara/places?search=hampi', label: 'Hampi (Vijayanagara)', subtitle: 'Heritage destination in Vijayanagara District, Karnataka' })
    ])
  }),
  Object.freeze({
    id: 'munnar',
    terms: Object.freeze(['munnar']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'kerala', districtSlug: 'idukki', url: '/state/kerala/idukki/places?search=munnar', label: 'Munnar (Idukki)', subtitle: 'Hill destination in Idukki District, Kerala' })
    ])
  }),
  Object.freeze({
    id: 'andaman',
    terms: Object.freeze(['andaman', 'andaman islands', 'andaman and nicobar', 'andaman and nicobar islands', 'havelock', 'swaraj dweep']),
    stateSlugs: Object.freeze(['andaman-and-nicobar-islands']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'andaman-and-nicobar-islands', districtSlug: 'south-andaman', url: '/state/andaman-and-nicobar-islands/south-andaman', label: 'South Andaman', subtitle: 'Union Territory of Andaman and Nicobar Islands • Sri Vijaya Puram (Port Blair)' }),
      Object.freeze({ stateSlug: 'andaman-and-nicobar-islands', districtSlug: 'north-and-middle-andaman', url: '/state/andaman-and-nicobar-islands/north-and-middle-andaman', label: 'North and Middle Andaman', subtitle: 'Union Territory of Andaman and Nicobar Islands • Convoy/permit advisories apply' })
    ])
  }),
  Object.freeze({
    id: 'sri-vijaya-puram',
    terms: Object.freeze(['port blair', 'sri vijaya puram']),
    stateSlugs: Object.freeze(['andaman-and-nicobar-islands']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'andaman-and-nicobar-islands', districtSlug: 'south-andaman', url: '/state/andaman-and-nicobar-islands/south-andaman', label: 'Sri Vijaya Puram (South Andaman)', subtitle: 'Formerly Port Blair (renamed Sept 2024) • Andaman and Nicobar Islands' })
    ]),
    districtFirst: true
  }),
  Object.freeze({
    id: 'ladakh',
    terms: Object.freeze(['ladakh']),
    stateSlugs: Object.freeze(['ladakh']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'ladakh', districtSlug: 'leh', url: '/state/ladakh/leh', label: 'Leh District', subtitle: 'District in Union Territory of Ladakh (distinct from Kargil)' })
    ])
  }),
  Object.freeze({
    id: 'leh',
    terms: Object.freeze(['leh', 'leh ladakh']),
    stateSlugs: Object.freeze(['ladakh']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'ladakh', districtSlug: 'leh', url: '/state/ladakh/leh', label: 'Leh', subtitle: 'District in Union Territory of Ladakh' })
    ]),
    districtFirst: true
  }),
  Object.freeze({
    id: 'goa',
    terms: Object.freeze(['goa']),
    stateSlugs: Object.freeze(['goa']),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'goa', districtSlug: 'north-goa', url: '/state/goa/north-goa', label: 'North Goa', subtitle: 'District in Goa • HQ: Panaji' }),
      Object.freeze({ stateSlug: 'goa', districtSlug: 'south-goa', url: '/state/goa/south-goa', label: 'South Goa', subtitle: 'District in Goa • HQ: Margao' }),
      Object.freeze({ stateSlug: 'goa', districtSlug: 'kushavati', url: '/state/goa/kushavati', label: 'Kushavati', subtitle: 'District in Goa (notified Dec 2025) • HQ: Quepem' })
    ])
  }),
  Object.freeze({
    id: 'goa-districts',
    terms: Object.freeze(['north goa', 'south goa', 'kushavati']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'goa', districtSlug: 'north-goa', url: '/state/goa/north-goa', label: 'North Goa', subtitle: 'District in Goa • HQ: Panaji' }),
      Object.freeze({ stateSlug: 'goa', districtSlug: 'south-goa', url: '/state/goa/south-goa', label: 'South Goa', subtitle: 'District in Goa • HQ: Margao' }),
      Object.freeze({ stateSlug: 'goa', districtSlug: 'kushavati', url: '/state/goa/kushavati', label: 'Kushavati', subtitle: 'District in Goa (notified Dec 2025) • HQ: Quepem' })
    ]),
    matchTermToDistrictSlug: true
  }),
  Object.freeze({
    id: 'varanasi',
    terms: Object.freeze(['varanasi', 'kashi', 'banaras', 'benares']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'uttar-pradesh', districtSlug: 'varanasi', url: '/state/uttar-pradesh/varanasi', label: 'Varanasi', subtitle: 'District in Uttar Pradesh • Also known as Kashi / Banaras' })
    ]),
    excludePlaceNameRegex: /\b(kashipur|dakshina kashi|gupta kashi)\b/i
  }),
  Object.freeze({
    id: 'manali',
    terms: Object.freeze(['manali']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'himachal-pradesh', districtSlug: 'kullu', url: '/state/himachal-pradesh/kullu/places?search=manali', label: 'Manali (Kullu)', subtitle: 'Hill destination in Kullu District, Himachal Pradesh' })
    ])
  }),
  Object.freeze({
    id: 'jaipur',
    terms: Object.freeze(['jaipur', 'pink city']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'rajasthan', districtSlug: 'jaipur', url: '/state/rajasthan/jaipur', label: 'Jaipur', subtitle: 'District & Capital of Rajasthan • The Pink City' })
    ]),
    excludeNameRegex: /\bjoypur\b/i,
    excludeStateSlugs: Object.freeze(['west-bengal'])
  }),
  Object.freeze({
    id: 'alleppey',
    terms: Object.freeze(['alleppey', 'alappuzha']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'kerala', districtSlug: 'alappuzha', url: '/state/kerala/alappuzha', label: 'Alappuzha (Alleppey)', subtitle: 'District in Kerala • Alleppey is an official alias of Alappuzha' })
    ])
  }),
  Object.freeze({
    id: 'amritsar',
    terms: Object.freeze(['amritsar']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'punjab', districtSlug: 'amritsar', url: '/state/punjab/amritsar', label: 'Amritsar', subtitle: 'District in Punjab' })
    ])
  }),
  Object.freeze({
    id: 'shillong',
    terms: Object.freeze(['shillong']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'meghalaya', districtSlug: 'east-khasi-hills', url: '/state/meghalaya/east-khasi-hills', label: 'Shillong (East Khasi Hills)', subtitle: 'Capital of Meghalaya • East Khasi Hills District' })
    ])
  }),
  Object.freeze({
    id: 'umiam-lake',
    terms: Object.freeze(['umiam', 'umiam lake', 'barapani']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'meghalaya', districtSlug: 'ri-bhoi', url: '/state/meghalaya/ri-bhoi', label: 'Umiam Lake (Ri Bhoi)', subtitle: 'Located in Ri Bhoi District, Meghalaya (not East Khasi Hills)' })
    ]),
    excludeDistrictSlugs: Object.freeze(['east-khasi-hills'])
  }),
  Object.freeze({
    id: 'jaisalmer',
    terms: Object.freeze(['jaisalmer', 'golden city']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'rajasthan', districtSlug: 'jaisalmer', url: '/state/rajasthan/jaisalmer', label: 'Jaisalmer', subtitle: 'District in Rajasthan • The Golden City' })
    ])
  }),
  Object.freeze({
    id: 'gokarna',
    terms: Object.freeze(['gokarna']),
    stateSlugs: Object.freeze([]),
    districts: Object.freeze([
      Object.freeze({ stateSlug: 'karnataka', districtSlug: 'uttara-kannada', url: '/state/karnataka/uttara-kannada/places?search=gokarna', label: 'Gokarna (Uttara Kannada)', subtitle: 'Coastal town in Uttara Kannada District, Karnataka' })
    ])
  })
]);

export function normalizeSearchQuery(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]+/g, ' ')
    .replace(/[-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchAliasRules(rawQuery) {
  const norm = normalizeSearchQuery(rawQuery);
  if (!norm) return { norm: '', rules: [] };
  const matched = [];
  for (const rule of SEARCH_ALIAS_RULES) {
    if (rule.terms.includes(norm)) {
      matched.push(rule);
    }
  }
  return { norm, rules: matched };
}

function buildCanonicalStateUrl(slug) {
  return slug ? `/state/${slug}` : '/states';
}

function buildCanonicalDistrictUrl(stateSlug, districtSlug) {
  if (stateSlug && districtSlug) return `/state/${stateSlug}/${districtSlug}`;
  if (stateSlug) return `/state/${stateSlug}`;
  return '/states';
}

function buildCanonicalPlaceUrl(p) {
  if (p.place_slug && p.district_slug && p.state_slug) {
    return `/state/${p.state_slug}/${p.district_slug}/places/${p.place_slug}`;
  }
  if (p.place_slug) {
    return `/places/${p.place_slug}`;
  }
  return '/top-places';
}

function mapStateRow(s) {
  const imgContract = resolveEntityImageContract(s);
  return {
    id: `state-${s.id}`,
    name: s.name,
    type: s.region_type === 'state' ? 'State' : 'Union Territory',
    slug: s.slug,
    subtitle: `Capital: ${s.capital || 'N/A'} • ${s.region_type === 'state' ? 'State Directory' : 'Union Territory'}`,
    url: buildCanonicalStateUrl(s.slug),
    image: imgContract.image,
    thumbnailUrl: imgContract.thumbnailUrl,
    backupImage: imgContract.backupImage,
    onlineImageId: imgContract.onlineImageId,
    photographer: imgContract.photographer,
    license: imgContract.license,
    attribution: imgContract.attribution,
    sourcePageUrl: imgContract.sourcePageUrl
  };
}

function mapDistrictRow(d, override = null) {
  const imgContract = resolveEntityImageContract(d, { forcePlaceholderFallback: true });
  return {
    id: override?.id || `district-${d.id}`,
    name: override?.label || d.name,
    type: override?.type || 'District',
    slug: d.slug,
    stateName: d.state_name,
    stateSlug: d.state_slug,
    subtitle: override?.subtitle || `District in ${d.state_name} • HQ: ${d.headquarters || d.name}`,
    url: override?.url || buildCanonicalDistrictUrl(d.state_slug, d.slug),
    image: imgContract.image,
    thumbnailUrl: imgContract.thumbnailUrl,
    backupImage: imgContract.backupImage,
    onlineImageId: imgContract.onlineImageId,
    photographer: imgContract.photographer,
    license: imgContract.license,
    attribution: imgContract.attribution,
    sourcePageUrl: imgContract.sourcePageUrl
  };
}

function mapPlaceRow(p, hasRichMetadata) {
  const imgContract = resolveEntityImageContract(p);
  const entry = {
    id: `place-${p.id}`,
    name: p.name,
    type: p.badge || p.category || 'Tourist Attraction',
    subtitle: p.location || p.category || 'Scenic Landmark',
    url: buildCanonicalPlaceUrl(p),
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

  return entry;
}

export class SearchModel {
  static normalizeQuery(query) {
    return normalizeSearchQuery(query);
  }

  static matchAliases(query) {
    return matchAliasRules(query);
  }

  static async search(query, limit = 20) {
    if (!query || typeof query !== 'string') return [];
    const q = query.trim();
    if (q.length < 1) return [];

    const searchPattern = `%${q}%`;
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);

    const { norm: qNorm, rules: aliasRules } = matchAliasRules(q);
    const excludeDistrictSlugs = new Set();
    const excludeStateSlugs = new Set();
    const excludeNameRegexes = [];
    const excludePlaceNameRegexes = [];

    for (const rule of aliasRules) {
      (rule.excludeDistrictSlugs || []).forEach((s) => excludeDistrictSlugs.add(s));
      (rule.excludeStateSlugs || []).forEach((s) => excludeStateSlugs.add(s));
      if (rule.excludeNameRegex) excludeNameRegexes.push(rule.excludeNameRegex);
      if (rule.excludePlaceNameRegex) excludePlaceNameRegexes.push(rule.excludePlaceNameRegex);
    }

    const results = [];
    const seenResultIds = new Set();
    const pushUnique = (entry) => {
      if (!entry?.id || seenResultIds.has(entry.id)) return;
      seenResultIds.add(entry.id);
      results.push(entry);
    };

    // 0. Deterministic canonical alias resolution (ranked first, backed strictly by live DB rows)
    if (aliasRules.length > 0) {
      const targetStateSlugs = new Set();
      const targetDistrictPairs = [];
      for (const rule of aliasRules) {
        (rule.stateSlugs || []).forEach((slug) => targetStateSlugs.add(slug));
        for (const d of rule.districts || []) {
          if (rule.matchTermToDistrictSlug) {
            const normDistSlug = qNorm.replace(/\s+/g, '-');
            if (d.districtSlug !== normDistSlug) continue;
          }
          targetDistrictPairs.push(d);
        }
      }

      const fetchAliasStates = async () => {
        if (targetStateSlugs.size === 0) return [];
        const list = Array.from(targetStateSlugs);
        const ph = list.map(() => '?').join(', ');
        const [rows] = await queryWithTimeout(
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
           WHERE s.slug IN (${ph})`,
          list
        );
        return rows.map((row) => mapStateRow(row));
      };

      const fetchAliasDistricts = async () => {
        if (targetDistrictPairs.length === 0) return [];
        const whereParts = targetDistrictPairs.map(() => '(s.slug = ? AND d.slug = ?)');
        const params = targetDistrictPairs.flatMap((d) => [d.stateSlug, d.districtSlug]);
        const [rows] = await queryWithTimeout(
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
           WHERE ${whereParts.join(' OR ')}`,
          params
        );
        const byKey = new Map(rows.map((r) => [`${r.state_slug}:${r.slug}`, r]));
        const ordered = [];
        for (const spec of targetDistrictPairs) {
          const row = byKey.get(`${spec.stateSlug}:${spec.districtSlug}`);
          if (!row) continue;
          const isExactDistrictName = row.slug === qNorm.replace(/\s+/g, '-');
          ordered.push(
            mapDistrictRow(row, {
              id: `district-${row.id}`,
              label: spec.label,
              type: isExactDistrictName ? 'District' : 'Destination Alias',
              subtitle: spec.subtitle,
              url: spec.url
            })
          );
        }
        return ordered;
      };

      const [aliasStates, aliasDistricts] = await Promise.all([
        fetchAliasStates(),
        fetchAliasDistricts()
      ]);

      const districtFirst = aliasRules.some((r) => r.districtFirst);
      if (districtFirst) {
        aliasDistricts.forEach(pushUnique);
        aliasStates.forEach(pushUnique);
      } else {
        aliasStates.forEach(pushUnique);
        aliasDistricts.forEach(pushUnique);
      }
    }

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
      if (excludeStateSlugs.has(s.slug)) return;
      pushUnique(mapStateRow(s));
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
      if (excludeDistrictSlugs.has(d.slug) || excludeStateSlugs.has(d.state_slug)) return;
      if (excludeNameRegexes.some((rx) => rx.test(d.name))) return;
      pushUnique(mapDistrictRow(d));
    });

    // 3. Search Tourist Places (CIMS-aware)
    let hasRichMetadata = false;
    const [places] = await withSchemaRetry(async () => {
      const { enrichedColumns, hasPublicAccessStatus } = await getSchemaCapabilities();
      hasRichMetadata = Boolean(hasPublicAccessStatus);
      const visibility = enrichedColumns
        ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        : '';
      const altNamesCond = enrichedColumns ? ' OR p.alternative_names LIKE ?' : '';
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
      const whereParams = enrichedColumns
        ? [searchPattern, searchPattern, searchPattern, searchPattern, searchPattern]
        : [searchPattern, searchPattern, searchPattern, searchPattern];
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
       WHERE (p.name LIKE ? OR p.location LIKE ? OR p.description LIKE ? OR p.category LIKE ?${altNamesCond})${visibility}
       LIMIT 8`,
        whereParams
      );
    });

    places.forEach((p) => {
      if (p.district_slug && excludeDistrictSlugs.has(p.district_slug)) return;
      if (p.state_slug && excludeStateSlugs.has(p.state_slug)) return;
      if (excludeNameRegexes.some((rx) => rx.test(p.name) || rx.test(p.location || ''))) return;
      if (excludePlaceNameRegexes.some((rx) => rx.test(p.name))) return;
      pushUnique(mapPlaceRow(p, hasRichMetadata));
    });

    return results.slice(0, safeLimit);
  }
}

export default SearchModel;
