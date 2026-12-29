/**
 * Reusable Destination Taxonomy Normalizer (Pure, Deterministic, Zero Side Effects)
 *
 * Normalizes authoritative `tourist_places` metadata into stable canonical
 * taxonomy groups with explicit provenance and completeness states.
 * Independent of Express, MySQL, React, and user session state.
 */

export const PROVENANCE_STATES = Object.freeze({
  VERIFIED: 'verified',
  DERIVED: 'derived',
  UNKNOWN: 'unknown',
  NOT_APPLICABLE: 'not_applicable'
});

export const INTEREST_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'nature-scenic', label: 'Nature & Scenic Places' }),
  Object.freeze({ slug: 'mountains-hills', label: 'Mountains & Hills' }),
  Object.freeze({ slug: 'waterfalls-lakes', label: 'Waterfalls & Lakes' }),
  Object.freeze({ slug: 'beaches-coast', label: 'Beaches & Coast' }),
  Object.freeze({ slug: 'heritage-history', label: 'Heritage & History' }),
  Object.freeze({ slug: 'spiritual-pilgrimage', label: 'Spiritual Places' }),
  Object.freeze({ slug: 'wildlife-eco', label: 'Wildlife & Eco Tourism' }),
  Object.freeze({ slug: 'adventure-trekking', label: 'Adventure & Trekking' }),
  Object.freeze({ slug: 'culture-crafts', label: 'Culture & Crafts' }),
  Object.freeze({ slug: 'urban-leisure', label: 'Urban Leisure' }),
  Object.freeze({ slug: 'tea-rural', label: 'Tea & Rural Experiences' })
]);

export const SEASON_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'winter', label: 'Winter (Dec–Feb)' }),
  Object.freeze({ slug: 'spring', label: 'Spring (Mar)' }),
  Object.freeze({ slug: 'summer', label: 'Summer (Apr–Jun)' }),
  Object.freeze({ slug: 'monsoon', label: 'Monsoon (Jul–Sep)' }),
  Object.freeze({ slug: 'autumn', label: 'Autumn (Oct–Nov)' }),
  Object.freeze({ slug: 'year-round', label: 'Year-Round' })
]);

export const SEASON_MONTH_MAP = Object.freeze({
  winter: Object.freeze([12, 1, 2]),
  spring: Object.freeze([3]),
  summer: Object.freeze([4, 5, 6]),
  monsoon: Object.freeze([7, 8, 9]),
  autumn: Object.freeze([10, 11])
});

export const PACE_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'easy', label: 'Easy / Minimal Walking' }),
  Object.freeze({ slug: 'moderate', label: 'Moderate Effort' }),
  Object.freeze({ slug: 'difficult', label: 'Challenging / Steep' })
]);

export const SUITABILITY_DIMENSION_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'family', label: 'Family-Suitable Visits' }),
  Object.freeze({ slug: 'senior-friendly', label: 'Senior-Suitable Visits' })
]);

export const SUITABILITY_STATES = Object.freeze([
  'suitable',
  'suitable_with_precautions',
  'conditionally_suitable',
  'not_recommended',
  'unknown'
]);

export const DURATION_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'quick-stop', label: 'Quick Stop (under 1 hr)' }),
  Object.freeze({ slug: 'half-day', label: 'Half Day (1–4 hrs)' }),
  Object.freeze({ slug: 'full-day', label: 'Full Day (4–9 hrs)' }),
  Object.freeze({ slug: 'multi-day', label: 'Multi-Day / Overnight' })
]);

export const ENTRY_FEE_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'free', label: 'Free Entry' }),
  Object.freeze({ slug: 'paid', label: 'Paid Entry' })
]);

export const DISCOVERY_OPTIONS = Object.freeze([
  Object.freeze({ slug: 'popular', label: 'Popular' }),
  Object.freeze({ slug: 'top-rated', label: 'Top Rated' }),
  Object.freeze({ slug: 'offbeat', label: 'Offbeat' })
]);

export const WHOLE_TRIP_BUDGET_AVAILABILITY = Object.freeze({
  available: false,
  state: PROVENANCE_STATES.NOT_APPLICABLE,
  label: 'Whole-trip budget',
  message: 'Whole-trip budget recommendations are coming soon as reliable cost data becomes available.'
});

export const INTEREST_LABEL_MAP = Object.freeze(
  Object.fromEntries(INTEREST_OPTIONS.map((o) => [o.slug, o.label]))
);
export const SEASON_LABEL_MAP = Object.freeze(
  Object.fromEntries(SEASON_OPTIONS.map((o) => [o.slug, o.label]))
);
export const PACE_LABEL_MAP = Object.freeze(
  Object.fromEntries(PACE_OPTIONS.map((o) => [o.slug, o.label]))
);
export const DURATION_LABEL_MAP = Object.freeze(
  Object.fromEntries(DURATION_OPTIONS.map((o) => [o.slug, o.label]))
);
export const ENTRY_FEE_LABEL_MAP = Object.freeze(
  Object.fromEntries(ENTRY_FEE_OPTIONS.map((o) => [o.slug, o.label]))
);

// Editorial/status qualifiers found in `category` and `secondary_categories` that are NOT interests
const IGNORED_NON_INTEREST_QUALIFIERS = new Set([
  'offbeat',
  'offbeat darjeeling',
  'top rated',
  'top rated darjeeling',
  'popular',
  'informational only',
  'attraction',
  'darjeeling',
  'kalimpong',
  'purulia',
  'highest peak',
  'offbeat trail',
  'engineering',
  'zero point',
  'riyang'
]);

const REGIONAL_PREFIX_WORDS = [
  'darjeeling',
  'kalimpong',
  'purulia',
  'singalila',
  'teesta',
  'riyang',
  'jhalda',
  'karma kagyu',
  'odisha',
  'kalinga',
  'vijayanagara',
  'chola',
  'dravidian',
  'pala-sena',
  'pala sena',
  'offbeat',
  'top rated',
  'historic',
  'historical',
  'ancient',
  'major',
  'hidden',
  'scenic',
  'remote',
  'quiet',
  'deep',
  'high-altitude',
  'high altitude',
  'panoramic',
  'misty',
  'zero point',
  'foothills',
  'submerged',
  'protected',
  'biodynamic',
  'organic',
  'traditional',
  'state',
  'national',
  'unesco',
  'asi',
  '360-degree',
  '360 degree'
];

// Deterministic phrase/stem rules mapping normalized category segments -> canonical interest slugs.
// Ordered deliberately; avoids broad ambiguous guesses.
const INTEREST_RULES = Object.freeze([
  // Mountains & Hills
  {
    slug: 'mountains-hills',
    patterns: [
      /\bmountain(?:s|eering)?\b/,
      /\bhill(?:s|top|side| station)?\b/,
      /\bpeak(?:s)?\b/,
      /\bsummit(?:s)?\b/,
      /\bridge(?:s)?\b/,
      /\bvalley(?:s)?\b/,
      /\bcliff(?:s|side)?\b/,
      /\bescarpment\b/,
      /\bcanyon(?:s)?\b/,
      /\bplateau\b/
    ]
  },
  // Waterfalls, Lakes, Dams, Backwaters
  {
    slug: 'waterfalls-lakes',
    patterns: [
      /\bwaterfall(?:s)?\b/,
      /\bcascade(?:s)?\b/,
      /\blake(?:s|side)?\b/,
      /\bdam(?:s)?\b/,
      /\breservoir(?:s)?\b/,
      /\bbackwater(?:s)?\b/,
      /\bwetland(?:s)?\b/,
      /\bboating\b/,
      /\bconfluence\b/,
      /\bperennial spring(?:s)?\b/,
      /\bnatural spring(?:s)?\b/,
      /\bspring(?:s)?\b/
    ]
  },
  // Beaches & Coast
  {
    slug: 'beaches-coast',
    patterns: [
      /\bbeach(?:es)?\b/,
      /\bcoast(?:line|al)?\b/,
      /\bisland(?:s)?\b/,
      /\bwater sports?\b/
    ]
  },
  // Heritage & History
  {
    slug: 'heritage-history',
    patterns: [
      /(?<!geo[- ])\bheritage\b/,
      /\bhistor(?:y|ic|ical)\b/,
      /\barchaeolog(?:y|ical)\b/,
      /\bfort(?:s)?\b/,
      /\bcitadel(?:s)?\b/,
      /\bpalace(?:s)?\b/,
      /\broyal residence\b/,
      /\bruin(?:s)?\b/,
      /\bmonument(?:s)?\b/,
      /\bmuseum(?:s)?\b/,
      /\bmemorial(?:s)?\b/,
      /\bcolonial\b/,
      /\bterracotta\b/,
      /\bdeul(?:s)?\b/,
      /\bpanchayatana\b/,
      /\barchitecture\b/,
      /\bcemetery\b/,
      /\bchimney\b/,
      /\bcantonment\b/,
      /\bworkshop settlement\b/,
      /\brailway\b/,
      /\bstate protected\b/,
      /\basi protected\b/,
      /\bnaval\b/,
      /\brock[- ]cut cave(?:s)?\b/,
      /\bcave(?:s)?\b/,
      /\bsister nivedita\b/,
      /\bseminary\b/,
      /\bscience\b/,
      /\bastronomy\b/,
      /\bplanetarium\b/,
      /\bengineering landmark\b/
    ]
  },
  // Spiritual & Pilgrimage
  {
    slug: 'spiritual-pilgrimage',
    patterns: [
      /\bspiritual\b/,
      /\bpilgrim(?:age)?\b/,
      /\btemple(?:s)?\b/,
      /\bshrine(?:s)?\b/,
      /\bmonaster(?:y|ies)\b/,
      /\bbuddhist\b/,
      /\bhindu\b/,
      /\bjain\b/,
      /\bchurch(?:es)?\b/,
      /\banglican\b/,
      /\bashram(?:s)?\b/,
      /\bsacred\b/,
      /\breligious\b/,
      /\bjyotirlinga\b/,
      /\bpancharama\b/,
      /\bpancha bhoota\b/,
      /\bsun temple(?:s)?\b/,
      /\bsyncretic\b/,
      /\briver ghat(?:s)?\b/
    ]
  },
  // Wildlife & Eco Tourism
  {
    slug: 'wildlife-eco',
    patterns: [
      /\bwildlife\b/,
      /\beco[- ]?tourism\b/,
      /\beco park\b/,
      /\beco cluster\b/,
      /\beco forest\b/,
      /\beco village\b/,
      /\beco hamlet\b/,
      /\bsanctuary\b/,
      /\bnational parks?\b/,
      /\bmangrove(?:s)?\b/,
      /\bbird(?:s|ing|watching)?\b/,
      /\bavian\b/,
      /\bflamingo(?:s)?\b/,
      /\bhornbill\b/,
      /\belephant\b/,
      /\bsalamander\b/,
      /\bgrassland(?:s)?\b/,
      /\bramsar\b/,
      /\bforest\b/,
      /\bzoological\b/,
      /\bconservation\b/,
      /\bnature interpretation\b/
    ]
  },
  // Adventure & Trekking
  {
    slug: 'adventure-trekking',
    patterns: [
      /\badventure\b/,
      /\btrek(?:king| trail| village| base| hub| camp| trailhead)?\b/,
      /\brock climbing\b/,
      /\bclimbing\b/,
      /\bcamp(?:ing)?\b/,
      /\btrail\b/,
      /\bmountaineering\b/
    ]
  },
  // Culture & Crafts
  {
    slug: 'culture-crafts',
    patterns: [
      /\bcultur(?:e|al)\b/,
      /\bcraft(?:s| centre)?\b/,
      /\bhandicraft(?:s)?\b/,
      /\bchhau\b/,
      /\bfolk(?:lore)?\b/,
      /\btribal\b/,
      /\bfine arts?\b/,
      /\bgallery\b/,
      /\bart\b/,
      /\bmusical\b/
    ]
  },
  // Urban Leisure
  {
    slug: 'urban-leisure',
    patterns: [
      /\burban\b/,
      /\bleisure\b/,
      /\bamusement\b/,
      /\bwater park\b/,
      /\btown park\b/,
      /\bcity park\b/,
      /\bpublic park\b/,
      /\bvalley park\b/,
      /\bterraced park\b/,
      /\bpicnic park\b/,
      /\bhilltop parks?\b/,
      /\bpromenade\b/,
      /\bpedestrian\b/,
      /\bpicnic\b/,
      /\bmarket\b/
    ]
  },
  // Tea & Rural Experiences
  {
    slug: 'tea-rural',
    patterns: [
      /\btea(?:[- ]estate| garden| valley)?\b/,
      /\brural\b/,
      /\borchard(?:s)?\b/,
      /\bhorticulture\b/,
      /\borganic\b/,
      /\bhamlet\b/,
      /\bvillage\b/,
      /\bcinchona\b/,
      /\bhawaghar\b/
    ]
  },
  // Nature & Scenic (explicit natural/scenic terms)
  {
    slug: 'nature-scenic',
    patterns: [
      /\bnature\b/,
      /\bscenic\b/,
      /\bviewpoint(?:s)?\b/,
      /\boverlook\b/,
      /\bsunrise\b/,
      /\bsunset\b/,
      /\bmist\b/,
      /\briver(?:front| valley)?\b/,
      /\bstream(?:side)?\b/,
      /\bravine\b/,
      /\bpine(?: hill| ridge| garden)?\b/,
      /\bbotanical garden\b/,
      /\bgarden\b/,
      /\bgeo[- ]?heritage\b/,
      /\bgeosite\b/,
      /\bgeotourism\b/,
      /\brock formation(?:s)?\b/,
      /\bpalash\b/,
      /\bstargazing\b/,
      /\bmeadow(?:s)?\b/
    ]
  }
]);

// Spelling normalization for known variants before rule evaluation
const SPELLING_REPLACEMENTS = [
  [/\bgeoheritage\b/g, 'geo-heritage'],
  [/\becotourism\b/g, 'eco-tourism'],
  [/\bview\s+point\b/g, 'viewpoint'],
  [/\bwater\s+fall\b/g, 'waterfall'],
  [/\bbird\s+watching\b/g, 'birdwatching'],
  [/\btea[- ]estate\b/g, 'tea estate']
];

const FAMILY_SUITABILITY_MAP = Object.freeze({
  suitable: { value: 'suitable', state: PROVENANCE_STATES.VERIFIED },
  suitable_with_precautions: { value: 'suitable_with_precautions', state: PROVENANCE_STATES.VERIFIED },
  suitable_with_supervision: { value: 'suitable_with_precautions', state: PROVENANCE_STATES.DERIVED },
  strict_supervision_cliff: { value: 'suitable_with_precautions', state: PROVENANCE_STATES.DERIVED },
  suitable_with_stamina: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  suitable_from_base: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  suitable_dam_views: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  challenging_young_children: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  not_recommended: { value: 'not_recommended', state: PROVENANCE_STATES.VERIFIED },
  unknown: { value: 'unknown', state: PROVENANCE_STATES.UNKNOWN }
});

const SENIOR_SUITABILITY_MAP = Object.freeze({
  suitable: { value: 'suitable', state: PROVENANCE_STATES.VERIFIED },
  suitable_with_precautions: { value: 'suitable_with_precautions', state: PROVENANCE_STATES.VERIFIED },
  caution_uneven_rock: { value: 'suitable_with_precautions', state: PROVENANCE_STATES.DERIVED },
  easy_roadside_views: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  suitable_on_paths: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  base_views_only: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  dam_road_easy_hill_hard: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  challenging_stairs: { value: 'conditionally_suitable', state: PROVENANCE_STATES.DERIVED },
  not_recommended: { value: 'not_recommended', state: PROVENANCE_STATES.VERIFIED },
  not_recommended_mobility_issues: { value: 'not_recommended', state: PROVENANCE_STATES.DERIVED },
  unknown: { value: 'unknown', state: PROVENANCE_STATES.UNKNOWN }
});

const WHEELCHAIR_MAP = Object.freeze({
  accessible: 'accessible',
  yes: 'accessible',
  limited: 'limited',
  not_recommended: 'not_recommended',
  not_accessible: 'not_accessible',
  no: 'not_accessible',
  unknown: 'unknown'
});

const MONTH_NAME_MAP = Object.freeze({
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
});

const MONTH_TOKEN = 'january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec';
const MONTH_RANGE_RE = new RegExp(`\\b(${MONTH_TOKEN})\\b\\s*(?:to|[-–—])\\s*\\b(${MONTH_TOKEN})\\b`, 'gi');
const SINGLE_MONTH_RE = new RegExp(`\\b(${MONTH_TOKEN})\\b`, 'gi');

function safeParseJson(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeTokenText(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.toLowerCase().trim();
  // Convert parenthetical tokens like "Natural Spring (Geosite)" into separate phrase space
  text = text.replace(/[()[\]]/g, ' , ');
  text = text.replace(/\s+/g, ' ');
  for (const [re, replacement] of SPELLING_REPLACEMENTS) {
    text = text.replace(re, replacement);
  }
  return text.trim();
}

function stripQualifiers(segment) {
  let s = segment.trim();
  for (const q of REGIONAL_PREFIX_WORDS) {
    const re = new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
    s = s.replace(re, ' ');
  }
  return s.replace(/[\s\-–—]+/g, ' ').trim();
}

function splitCategorySegments(raw) {
  const normalized = normalizeTokenText(raw);
  if (!normalized) return [];
  return normalized
    .split(/\s*(?:&|,|\/|;|\|)\s*/)
    .map((part) => part.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').trim())
    .filter(Boolean);
}

/**
 * Normalizes `category` and `secondary_categories` into canonical interest slugs.
 * Explicitly separates ignored discovery/regional qualifiers from genuinely unmapped values.
 */
export function normalizeInterests(category, secondaryCategories = []) {
  const parsedSecondary = Array.isArray(secondaryCategories)
    ? secondaryCategories
    : safeParseJson(secondaryCategories, []);
  const secondaryList = Array.isArray(parsedSecondary)
    ? parsedSecondary.filter((x) => typeof x === 'string' && x.trim())
    : [];

  const sourceEntries = [];
  if (typeof category === 'string' && category.trim()) {
    sourceEntries.push({ raw: category.trim(), source: 'category' });
  }
  for (const sec of secondaryList) {
    sourceEntries.push({ raw: sec.trim(), source: 'secondary_categories' });
  }

  if (sourceEntries.length === 0) {
    return {
      values: [],
      state: PROVENANCE_STATES.UNKNOWN,
      completeness: 'unmapped',
      source: 'none',
      sourceValues: [],
      ignoredQualifiers: [],
      unmappedValues: [],
      perValueSource: {}
    };
  }

  const matchedSlugs = new Set();
  const perValueSource = {};
  const ignoredQualifiers = new Set();
  const unmappedValues = new Set();
  let hasPrimary = false;
  let hasSecondary = false;

  for (const entry of sourceEntries) {
    if (entry.source === 'category') hasPrimary = true;
    if (entry.source === 'secondary_categories') hasSecondary = true;

    const segments = splitCategorySegments(entry.raw);
    for (const seg of segments) {
      if (!seg) continue;

      if (IGNORED_NON_INTEREST_QUALIFIERS.has(seg)) {
        ignoredQualifiers.add(seg);
        continue;
      }

      // Skip pure elevation/number qualifiers like "699 m" or "12th-c."
      if (/^\d+(?:\.\d+)?\s*m(?:eters?)?$/.test(seg)) {
        ignoredQualifiers.add(seg);
        continue;
      }

      const segmentHits = [];
      for (const rule of INTEREST_RULES) {
        if (rule.patterns.some((re) => re.test(seg))) {
          segmentHits.push(rule.slug);
        }
      }

      if (segmentHits.length > 0) {
        for (const slug of segmentHits) {
          matchedSlugs.add(slug);
          if (!perValueSource[slug]) {
            perValueSource[slug] = entry.source;
          }
        }
      } else {
        const stripped = stripQualifiers(seg);
        if (!stripped || IGNORED_NON_INTEREST_QUALIFIERS.has(stripped)) {
          ignoredQualifiers.add(seg);
        } else {
          unmappedValues.add(seg);
        }
      }
    }
  }

  // Deterministic canonical order matching INTEREST_OPTIONS
  const orderedValues = INTEREST_OPTIONS
    .map((o) => o.slug)
    .filter((slug) => matchedSlugs.has(slug));
  const unmapped = Array.from(unmappedValues).sort();
  const ignored = Array.from(ignoredQualifiers).sort();

  let completeness = 'unmapped';
  if (orderedValues.length > 0 && unmapped.length === 0) {
    completeness = 'complete';
  } else if (orderedValues.length > 0 && unmapped.length > 0) {
    completeness = 'partial';
  }

  const source =
    hasPrimary && hasSecondary
      ? 'category+secondary_categories'
      : hasPrimary
        ? 'category'
        : 'secondary_categories';

  return {
    values: orderedValues,
    state: orderedValues.length > 0 ? PROVENANCE_STATES.DERIVED : PROVENANCE_STATES.UNKNOWN,
    completeness,
    source,
    sourceValues: sourceEntries.map((e) => e.raw),
    ignoredQualifiers: ignored,
    unmappedValues: unmapped,
    perValueSource
  };
}

/**
 * Parses `best_time_to_visit` free text deterministically into month bitmap (1..12) + season slugs.
 * Never infers climate suitability from State or District.
 */
export function normalizeSeason(rawBestTime) {
  if (typeof rawBestTime !== 'string' || !rawBestTime.trim()) {
    return {
      values: [],
      months: [],
      monthBitmap: 0,
      isYearRound: false,
      state: PROVENANCE_STATES.UNKNOWN,
      source: 'best_time_to_visit',
      rawValue: null
    };
  }

  const rawValue = rawBestTime.trim();
  const lower = rawValue.toLowerCase();

  // Check explicit year-round phrasing first
  if (/\byear[- ]round\b|\ball[- ]year\b|\bthroughout the year\b/.test(lower)) {
    const allMonths = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    return {
      values: ['year-round', 'winter', 'spring', 'summer', 'monsoon', 'autumn'],
      months: allMonths,
      monthBitmap: (1 << 12) - 1,
      isYearRound: true,
      state: PROVENANCE_STATES.DERIVED,
      source: 'best_time_to_visit',
      rawValue
    };
  }

  // Strip parenthetical qualifiers so caveats like "(avoid heavy downpours)" or secondary harvest notes
  // do not pollute primary travel months.
  const primaryText = lower.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

  const monthSet = new Set();
  const maskedText = primaryText.replace(MONTH_RANGE_RE, (_, startName, endName) => {
    const start = MONTH_NAME_MAP[startName.toLowerCase()];
    const end = MONTH_NAME_MAP[endName.toLowerCase()];
    if (start && end) {
      let cur = start;
      let steps = 0;
      while (steps < 12) {
        monthSet.add(cur);
        if (cur === end) break;
        cur = cur === 12 ? 1 : cur + 1;
        steps += 1;
      }
    }
    return ' ';
  });

  // Only pick standalone months not inside cautionary phrases ("avoid", "except", "closed")
  const clauseParts = maskedText.split(/[,;/]/);
  for (const clause of clauseParts) {
    if (/\b(?:avoid|except|closed|not recommended|no entry)\b/.test(clause)) continue;
    let m;
    SINGLE_MONTH_RE.lastIndex = 0;
    while ((m = SINGLE_MONTH_RE.exec(clause)) !== null) {
      const num = MONTH_NAME_MAP[m[1].toLowerCase()];
      if (num) monthSet.add(num);
    }
  }

  if (monthSet.size === 0) {
    return {
      values: [],
      months: [],
      monthBitmap: 0,
      isYearRound: false,
      state: PROVENANCE_STATES.UNKNOWN,
      source: 'best_time_to_visit',
      rawValue
    };
  }

  const months = Array.from(monthSet).sort((a, b) => a - b);
  let monthBitmap = 0;
  for (const m of months) {
    monthBitmap |= 1 << (m - 1);
  }

  const values = [];
  if (months.length === 12) {
    values.push('year-round');
  }
  for (const [seasonSlug, seasonMonths] of Object.entries(SEASON_MONTH_MAP)) {
    if (seasonMonths.some((sm) => monthSet.has(sm))) {
      values.push(seasonSlug);
    }
  }

  return {
    values,
    months,
    monthBitmap,
    isYearRound: months.length === 12,
    state: PROVENANCE_STATES.DERIVED,
    source: 'best_time_to_visit',
    rawValue
  };
}

/**
 * Normalizes `physical_accessibility` (kept distinct from adventure suitability).
 */
export function normalizePace(rawPhysicalAccessibility) {
  const clean = typeof rawPhysicalAccessibility === 'string'
    ? rawPhysicalAccessibility.trim().toLowerCase()
    : '';
  if (clean === 'easy' || clean === 'moderate' || clean === 'difficult') {
    return {
      value: clean,
      state: PROVENANCE_STATES.VERIFIED,
      source: 'physical_accessibility',
      rawValue: rawPhysicalAccessibility
    };
  }
  return {
    value: 'unknown',
    state: PROVENANCE_STATES.UNKNOWN,
    source: 'physical_accessibility',
    rawValue: rawPhysicalAccessibility || null
  };
}

/**
 * Normalizes family and senior suitability independently, preserving nuanced states.
 * Never fabricates solo/romantic suitability or folds wheelchair/offbeat into travel style.
 */
export function normalizeTravelSuitability(accessibilityDetails) {
  const parsed = safeParseJson(accessibilityDetails, null);
  const rawFamily = typeof parsed?.familySuitability === 'string'
    ? parsed.familySuitability.trim().toLowerCase()
    : '';
  const rawSenior = typeof parsed?.seniorSuitability === 'string'
    ? parsed.seniorSuitability.trim().toLowerCase()
    : '';
  const rawWheelchair = typeof parsed?.wheelchairAccessible === 'string'
    ? parsed.wheelchairAccessible.trim().toLowerCase()
    : '';

  const famMapped = rawFamily ? FAMILY_SUITABILITY_MAP[rawFamily] : null;
  const senMapped = rawSenior ? SENIOR_SUITABILITY_MAP[rawSenior] : null;
  const wheelchairMapped = rawWheelchair ? WHEELCHAIR_MAP[rawWheelchair] || 'unknown' : 'unknown';

  return {
    family: {
      value: famMapped ? famMapped.value : 'unknown',
      state: famMapped ? famMapped.state : PROVENANCE_STATES.UNKNOWN,
      source: 'accessibility_details_json.familySuitability',
      rawValue: rawFamily || null
    },
    senior: {
      value: senMapped ? senMapped.value : 'unknown',
      state: senMapped ? senMapped.state : PROVENANCE_STATES.UNKNOWN,
      source: 'accessibility_details_json.seniorSuitability',
      rawValue: rawSenior || null
    },
    // Kept strictly separate from travel suitability preferences
    accessibility: {
      wheelchairAccessible: wheelchairMapped,
      state: rawWheelchair && wheelchairMapped !== 'unknown'
        ? (rawWheelchair === wheelchairMapped ? PROVENANCE_STATES.VERIFIED : PROVENANCE_STATES.DERIVED)
        : PROVENANCE_STATES.UNKNOWN,
      source: 'accessibility_details_json.wheelchairAccessible',
      rawValue: rawWheelchair || null
    }
  };
}

/**
 * Normalizes `visitor_info_json.recommendedDuration` deterministically.
 * Ambiguous mixed values (e.g. "2–3 hours or overnight") stay `unknown`.
 */
export function normalizeDuration(rawRecommendedDuration) {
  if (typeof rawRecommendedDuration !== 'string' || !rawRecommendedDuration.trim()) {
    return {
      value: 'unknown',
      state: PROVENANCE_STATES.UNKNOWN,
      source: 'visitor_info_json.recommendedDuration',
      rawValue: null
    };
  }

  const rawValue = rawRecommendedDuration.trim();
  const lower = rawValue.toLowerCase();
  const hasMinutes = /\bmin(?:ute)?s?\b/.test(lower);
  const hasHours = /\bh(?:ou)?rs?\b/.test(lower);
  const hasDays = /\bdays?\b/.test(lower);
  const hasOvernight = /\bovernight\b/.test(lower);

  // Ambiguous alternative between short visit and overnight/multi-day stays unknown
  if ((hasHours || hasMinutes) && (hasDays || hasOvernight)) {
    return {
      value: 'unknown',
      state: PROVENANCE_STATES.UNKNOWN,
      source: 'visitor_info_json.recommendedDuration',
      rawValue
    };
  }

  if (hasOvernight || hasDays) {
    const dayRange = lower.match(/(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)\s*days?/);
    const singleDay = lower.match(/(\d+(?:\.\d+)?)\s*days?/);
    const maxDays = dayRange ? Number(dayRange[2]) : (singleDay ? Number(singleDay[1]) : 2);
    if (hasOvernight || maxDays > 1) {
      return {
        value: 'multi-day',
        state: PROVENANCE_STATES.DERIVED,
        source: 'visitor_info_json.recommendedDuration',
        rawValue
      };
    }
    if (maxDays === 1) {
      return {
        value: 'full-day',
        state: PROVENANCE_STATES.DERIVED,
        source: 'visitor_info_json.recommendedDuration',
        rawValue
      };
    }
  }

  if (/\bfull[- ]day\b/.test(lower)) {
    return {
      value: 'full-day',
      state: PROVENANCE_STATES.DERIVED,
      source: 'visitor_info_json.recommendedDuration',
      rawValue
    };
  }

  if (hasMinutes && !hasHours) {
    const minRange = lower.match(/(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)\s*min/);
    const singleMin = lower.match(/(\d+(?:\.\d+)?)\s*min/);
    const maxMin = minRange ? Number(minRange[2]) : (singleMin ? Number(singleMin[1]) : NaN);
    if (Number.isFinite(maxMin)) {
      return {
        value: maxMin <= 60 ? 'quick-stop' : (maxMin <= 240 ? 'half-day' : 'full-day'),
        state: PROVENANCE_STATES.DERIVED,
        source: 'visitor_info_json.recommendedDuration',
        rawValue
      };
    }
  }

  if (hasHours) {
    const hrRange = lower.match(/(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)\s*h(?:ou)?rs?/);
    const singleHr = lower.match(/(\d+(?:\.\d+)?)\s*h(?:ou)?rs?/);
    const maxHr = hrRange ? Number(hrRange[2]) : (singleHr ? Number(singleHr[1]) : NaN);
    if (Number.isFinite(maxHr)) {
      let bucket = 'unknown';
      if (maxHr < 1) bucket = 'quick-stop';
      else if (maxHr <= 4) bucket = 'half-day';
      else if (maxHr <= 9) bucket = 'full-day';
      else bucket = 'multi-day';
      return {
        value: bucket,
        state: bucket === 'unknown' ? PROVENANCE_STATES.UNKNOWN : PROVENANCE_STATES.DERIVED,
        source: 'visitor_info_json.recommendedDuration',
        rawValue
      };
    }
  }

  return {
    value: 'unknown',
    state: PROVENANCE_STATES.UNKNOWN,
    source: 'visitor_info_json.recommendedDuration',
    rawValue
  };
}

/**
 * Normalizes `visitor_info_json.entryFeeStatus` independently of whole-trip budget.
 * Never equates free entry with a budget-friendly whole-trip experience.
 */
export function normalizeEntryFee(rawEntryFeeStatus) {
  const clean = typeof rawEntryFeeStatus === 'string'
    ? rawEntryFeeStatus.trim().toLowerCase()
    : '';
  if (clean === 'confirmed_free') {
    return {
      value: 'free',
      state: PROVENANCE_STATES.VERIFIED,
      source: 'visitor_info_json.entryFeeStatus',
      rawStatus: 'confirmed_free'
    };
  }
  if (clean === 'confirmed_paid') {
    return {
      value: 'paid',
      state: PROVENANCE_STATES.VERIFIED,
      source: 'visitor_info_json.entryFeeStatus',
      rawStatus: 'confirmed_paid'
    };
  }
  return {
    value: 'unknown',
    state: PROVENANCE_STATES.UNKNOWN,
    source: 'visitor_info_json.entryFeeStatus',
    rawStatus: clean === 'unconfirmed' ? 'unconfirmed' : null
  };
}

/**
 * Normalizes discovery flags (kept distinct from interests, suitability, and ratings).
 */
export function normalizeDiscoveryFlags(row) {
  const flags = [];
  if (row?.is_popular === true || row?.is_popular === 1) flags.push('popular');
  if (row?.is_top_rated === true || row?.is_top_rated === 1) flags.push('top-rated');
  if (row?.is_offbeat === true || row?.is_offbeat === 1) flags.push('offbeat');
  return {
    values: flags,
    isPopular: flags.includes('popular'),
    isTopRated: flags.includes('top-rated'),
    isOffbeat: flags.includes('offbeat'),
    state: PROVENANCE_STATES.VERIFIED,
    source: 'is_popular,is_top_rated,is_offbeat'
  };
}

/**
 * Preserves publication, access, and safety advisory information distinctly.
 * Never claims missing safety data means "confirmed safe".
 */
export function normalizeAdvisories(row) {
  const publicationStatus = row?.publication_status || 'publishable';
  const publicAccessStatus = row?.public_access_status || 'unconfirmed';
  const travelAdvisoryStatus = row?.travel_advisory_status || 'insufficient_info';
  const safetyNotes = typeof row?.safety_notes === 'string' && row.safety_notes.trim()
    ? row.safety_notes.trim()
    : null;

  const advisories = [];

  if (publicAccessStatus === 'permission_required') {
    advisories.push({
      type: 'access',
      code: 'permission_required',
      label: 'Permission / permit required',
      detail: 'Prior permission or permit may be required before visiting.'
    });
  } else if (publicAccessStatus === 'seasonal') {
    advisories.push({
      type: 'access',
      code: 'seasonal_access',
      label: 'Seasonal access',
      detail: 'Public access varies by season; verify current status before travel.'
    });
  } else if (publicAccessStatus === 'restricted') {
    advisories.push({
      type: 'access',
      code: 'restricted',
      label: 'Restricted access',
      detail: 'Public access is restricted; verify official authorization before visiting.'
    });
  }

  if (travelAdvisoryStatus === 'significant_hazards') {
    advisories.push({
      type: 'safety',
      code: 'significant_hazards',
      label: 'Significant hazard advisory',
      detail: safetyNotes || 'Significant safety hazards reported; plan carefully with local guidance.'
    });
  } else if (travelAdvisoryStatus === 'precautions_required') {
    advisories.push({
      type: 'safety',
      code: 'precautions_required',
      label: 'Travel precautions advised',
      detail: safetyNotes || 'Standard travel precautions apply for terrain, weather, or access.'
    });
  } else if (publicationStatus === 'publishable_with_advisory' && advisories.length === 0) {
    advisories.push({
      type: 'publication',
      code: 'publishable_with_advisory',
      label: 'Visitor advisory applies',
      detail: safetyNotes || 'Check current local visitor guidance prior to departure.'
    });
  }

  return {
    publicationStatus,
    publicAccessStatus,
    travelAdvisoryStatus,
    safetyNotes,
    items: advisories
  };
}

/**
 * Resolves the canonical public frontend URL for a destination using verified app routes.
 */
export function resolveCanonicalDestinationUrl(stateSlug, districtSlug, spotSlug) {
  const cleanSpot = typeof spotSlug === 'string' ? spotSlug.trim().toLowerCase() : '';
  if (!cleanSpot) return null;
  const cleanState = typeof stateSlug === 'string' ? stateSlug.trim().toLowerCase() : '';
  const cleanDistrict = typeof districtSlug === 'string' ? districtSlug.trim().toLowerCase() : '';
  if (cleanState && cleanDistrict) {
    return `/states/${encodeURIComponent(cleanState)}/${encodeURIComponent(cleanDistrict)}/places/${encodeURIComponent(cleanSpot)}`;
  }
  return `/places/${encodeURIComponent(cleanSpot)}`;
}

/**
 * Normalizes a single authoritative `tourist_places` row into a reusable taxonomy record.
 */
export function normalizeDestinationRecord(row) {
  if (!row) return null;
  const visitorInfo = safeParseJson(row.visitor_info_json, null);
  const secondaryCategories = safeParseJson(row.secondary_categories, []);
  const suitabilityBundle = normalizeTravelSuitability(row.accessibility_details_json);

  const imageUrl = row.online_image_url || row.backup_image_url || row.local_image_url || row.image_url || '/images/destination-placeholder.svg';
  const backupImage =
    (row.backup_image_url && row.backup_image_url !== imageUrl ? row.backup_image_url : null) ||
    (row.local_image_url && row.local_image_url !== imageUrl ? row.local_image_url : null) ||
    null;
  const thumbnailUrl = row.online_thumbnail_url || row.backup_thumbnail_url || imageUrl;
  const hasActivePrimaryImage = Boolean(row.online_image_id && row.online_image_url);

  const stateSlug = row.state_slug ? String(row.state_slug).trim().toLowerCase() : null;
  const districtSlug = row.district_slug ? String(row.district_slug).trim().toLowerCase() : null;
  const slug = row.slug ? String(row.slug).trim().toLowerCase() : null;

  return {
    id: Number(row.id),
    name: row.name || '',
    slug,
    stateId: row.state_id != null ? Number(row.state_id) : null,
    stateName: row.state_name || null,
    stateSlug,
    districtId: row.district_id != null ? Number(row.district_id) : null,
    districtName: row.district_name || null,
    districtSlug,
    description: typeof row.description === 'string' ? row.description.trim() : '',
    image: imageUrl,
    backupImage,
    thumbnailUrl,
    hasActivePrimaryImage,
    canonicalUrl: resolveCanonicalDestinationUrl(stateSlug, districtSlug, slug),
    publicationStatus: row.publication_status || 'publishable',
    taxonomy: {
      interests: normalizeInterests(row.category, secondaryCategories),
      season: normalizeSeason(row.best_time_to_visit),
      pace: normalizePace(row.physical_accessibility),
      suitability: {
        family: suitabilityBundle.family,
        senior: suitabilityBundle.senior
      },
      accessibility: suitabilityBundle.accessibility,
      duration: normalizeDuration(visitorInfo?.recommendedDuration),
      entryFee: normalizeEntryFee(visitorInfo?.entryFeeStatus),
      tripBudget: WHOLE_TRIP_BUDGET_AVAILABILITY,
      discovery: normalizeDiscoveryFlags(row),
      advisories: normalizeAdvisories(row)
    }
  };
}

export default {
  PROVENANCE_STATES,
  INTEREST_OPTIONS,
  SEASON_OPTIONS,
  SEASON_MONTH_MAP,
  PACE_OPTIONS,
  SUITABILITY_DIMENSION_OPTIONS,
  SUITABILITY_STATES,
  DURATION_OPTIONS,
  ENTRY_FEE_OPTIONS,
  DISCOVERY_OPTIONS,
  WHOLE_TRIP_BUDGET_AVAILABILITY,
  normalizeInterests,
  normalizeSeason,
  normalizePace,
  normalizeTravelSuitability,
  normalizeDuration,
  normalizeEntryFee,
  normalizeDiscoveryFlags,
  normalizeAdvisories,
  resolveCanonicalDestinationUrl,
  normalizeDestinationRecord
};
