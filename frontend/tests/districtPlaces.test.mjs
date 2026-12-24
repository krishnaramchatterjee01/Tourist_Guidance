import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISTRICT_CATEGORY_OPTIONS,
  normalizeSlug,
  normalizeDistrictCategory,
  buildDistrictLandingPath,
  buildDistrictPlacesUrl,
  filterDistrictAttractions,
  getDistrictListingHeading,
  resolveDistrictAboutText,
  resolveDistrictHeroProps,
  buildDistrictSpotDetailUrl,
  formatAccessWarningSummary,
  isVisitablePublicPlace,
  partitionDistrictPlacesByVisibility
} from '../src/utils/districtPlaces.js';

describe('District Landing & Tourist Spot Listing Utilities Suite', () => {
  test('Category options define exactly All, Top Rated, Offbeat with zero default selection', () => {
    assert.deepEqual(
      DISTRICT_CATEGORY_OPTIONS.map((c) => c.label),
      ['All', 'Top Rated', 'Offbeat']
    );
    assert.deepEqual(normalizeDistrictCategory('all'), {
      valid: true,
      category: 'all',
      requestedCategory: 'all'
    });
    assert.deepEqual(normalizeDistrictCategory('TOP-RATED'), {
      valid: true,
      category: 'top-rated',
      requestedCategory: 'top-rated'
    });
    assert.deepEqual(normalizeDistrictCategory('offbeat'), {
      valid: true,
      category: 'offbeat',
      requestedCategory: 'offbeat'
    });
    assert.deepEqual(normalizeDistrictCategory('', { hasSearch: true }), {
      valid: true,
      category: '',
      requestedCategory: ''
    });
    assert.deepEqual(normalizeDistrictCategory('invalid-cat'), {
      valid: false,
      category: '',
      requestedCategory: 'invalid-cat'
    });
  });

  test('URL builders encode slugs and trimmed search queries cleanly', () => {
    assert.equal(buildDistrictLandingPath('west_bengal', 'purulia'), '/states/west-bengal/purulia');
    assert.equal(
      buildDistrictPlacesUrl('west-bengal', 'purulia', { category: 'all' }),
      '/states/west-bengal/purulia/places?category=all'
    );
    assert.equal(
      buildDistrictPlacesUrl('west-bengal', 'purulia', { search: '  ayodhya hills  ' }),
      '/states/west-bengal/purulia/places?search=ayodhya+hills'
    );
    assert.equal(normalizeSlug('  South_24_Parganas '), 'south-24-parganas');
  });

  test('District attraction filtering matches case-insensitively and never returns other districts', () => {
    const puruliaSpots = [
      {
        name: 'Ayodhya Hills (Ajodhya Hills)',
        location: 'Baghmundi, Purulia',
        highlights: 'Bamni Falls, Turga Dam',
        description: 'Dalma Hill range plateau'
      },
      {
        name: 'Joychandi Pahar',
        location: 'Raghunathpur, Purulia',
        highlights: 'Rock Climbing, Chandi Mata Hilltop Temple',
        description: 'Rocky monadnock peak'
      }
    ];

    const ayodhyaMatches = filterDistrictAttractions(puruliaSpots, '  AYODHYA  ');
    assert.equal(ayodhyaMatches.length, 1);
    assert.equal(ayodhyaMatches[0].name, 'Ayodhya Hills (Ajodhya Hills)');

    const climbMatches = filterDistrictAttractions(puruliaSpots, 'climbing');
    assert.equal(climbMatches.length, 1);
    assert.equal(climbMatches[0].name, 'Joychandi Pahar');

    const crossDistrict = filterDistrictAttractions(puruliaSpots, 'Darjeeling');
    assert.equal(crossDistrict.length, 0);
  });

  test('Dynamic headings format All, Top Rated, Offbeat, Search, and Invalid categories', () => {
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', category: 'all' }),
      'Explore All Places in Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', category: 'top-rated' }),
      'Top Rated Places in Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', category: 'offbeat' }),
      'Discover Offbeat Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', search: 'ayodhya' }),
      'Search Results in Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', validCategory: false }),
      'Category Unavailable in Purulia'
    );
  });

  test('resolveDistrictHeroProps prefers active verified CIMS image while preserving backup fallback metadata', () => {
    const props = resolveDistrictHeroProps({
      image: 'https://upload.wikimedia.org/commons/Baronti_Lake.JPG',
      heroImage: 'https://thumb.wikimedia.org/old-replaced.jpg',
      backupImage: 'https://upload.wikimedia.org/commons/backup.jpg',
      onlineImageId: 2397,
      photographer: 'Dr. Sibsankar Jana',
      license: 'CC BY-SA 4.0',
      attribution: 'Baronti Lake by Dr. Sibsankar Jana'
    });
    assert.equal(props.src, 'https://upload.wikimedia.org/commons/Baronti_Lake.JPG');
    assert.equal(props.backupImage, 'https://upload.wikimedia.org/commons/backup.jpg');
    assert.equal(props.onlineImageId, 2397);

    const placeholderHero = resolveDistrictHeroProps({
      image: '/images/destination-placeholder.svg',
      heroImage: 'https://upload.wikimedia.org/commons/verified-hero.jpg'
    });
    assert.equal(placeholderHero.src, 'https://upload.wikimedia.org/commons/verified-hero.jpg');
  });

  test('resolveDistrictAboutText, buildDistrictSpotDetailUrl, alias search, and warning formatting work safely', () => {
    const puruliaAbout = resolveDistrictAboutText({ slug: 'purulia', name: 'Purulia', shortDescription: 'Short' });
    assert.ok(puruliaAbout.includes('Chhau dance'));

    const genericAbout = resolveDistrictAboutText({ slug: 'bankura', name: 'Bankura', shortDescription: 'Terracotta heritage district' });
    assert.equal(genericAbout, 'Terracotta heritage district');

    assert.equal(
      buildDistrictSpotDetailUrl('west-bengal', 'purulia', 'bamni-falls'),
      '/states/west-bengal/purulia/places/bamni-falls'
    );

    const aliasSpots = [
      {
        name: 'Pakbirra Jain Temple Complex',
        bengaliName: 'পাকবিড়রা জৈন মন্দির',
        alternativeNames: ['Pakbira'],
        administrativeBlock: 'Puncha'
      }
    ];
    assert.equal(filterDistrictAttractions(aliasSpots, 'pakbira').length, 1);
    assert.equal(filterDistrictAttractions(aliasSpots, 'পাকবিড়রা').length, 1);

    const infoWarn = formatAccessWarningSummary({ publicationStatus: 'informational_only', publicAccessStatus: 'unconfirmed' });
    assert.equal(infoWarn.level, 'informational');
    assert.ok(infoWarn.label.includes('Informational site'));

    const restrictedInfoWarn = formatAccessWarningSummary({ publicationStatus: 'informational_only', publicAccessStatus: 'restricted' });
    assert.equal(restrictedInfoWarn.level, 'hazard');
    assert.equal(restrictedInfoWarn.label, 'Restricted public access');

    const hazardWarn = formatAccessWarningSummary({ travelAdvisoryStatus: 'significant_hazards', safetyNotes: 'Monsoon flash flood danger' });
    assert.equal(hazardWarn.level, 'hazard');
    assert.equal(hazardWarn.detail, 'Monsoon flash flood danger');

    // Ordinary open spots and general-advice open spots do not show noisy card warnings
    assert.equal(
      formatAccessWarningSummary({ publicationStatus: 'publishable', publicAccessStatus: 'open', travelAdvisoryStatus: 'none_identified' }),
      null
    );
    assert.equal(
      formatAccessWarningSummary({
        publicationStatus: 'publishable_with_advisory',
        publicAccessStatus: 'open',
        travelAdvisoryStatus: 'precautions_required',
        safetyNotes: 'Winding hillside ghat hairpins; avoid dark forest driving.'
      }),
      null
    );

    // Kashipur Rajbari retains verified Durga Puja seasonal restriction verbatim
    const kashipurWarn = formatAccessWarningSummary({
      publicationStatus: 'publishable_with_advisory',
      publicAccessStatus: 'seasonal',
      travelAdvisoryStatus: 'precautions_required',
      visitorInfo: { seasonalRestrictions: 'Open to visitors only during Durga Puja.' }
    });
    assert.equal(kashipurWarn.level, 'caution');
    assert.equal(kashipurWarn.label, 'Open to visitors only during Durga Puja.');

    // Operational permit restriction retains clear permit warning & compact badge
    const permitWarn = formatAccessWarningSummary({
      publicationStatus: 'publishable_with_advisory',
      publicAccessStatus: 'permission_required',
      travelAdvisoryStatus: 'precautions_required',
      visitorInfo: { requiredPermissions: 'Prior permit required for restricted plant zones.' }
    });
    assert.ok(permitWarn.label.includes('permit required'));
    assert.equal(permitWarn.badgeLabel, 'Permit Required');
  });

  test('Global restriction badge system distinguishes genuine restrictions from routine hours/reservations and handles null metadata safely', () => {
    // 1. Darjeeling Tiger Hill pre-dawn vehicle pass -> compact Permit Required (never Purulia plant text)
    const tigerHill = formatAccessWarningSummary({
      publicationStatus: 'publishable_with_advisory',
      publicAccessStatus: 'permission_required',
      travelAdvisoryStatus: 'precautions_required',
      visitorInfo: {
        requiredPermissions: 'Darjeeling Sadar Traffic Police pre-dawn vehicle pass/token regulated during peak season.'
      }
    });
    assert.equal(tigerHill.badgeLabel, 'Permit Required');
    assert.equal(tigerHill.level, 'caution');
    assert.ok(!/plant\s+zones/i.test(tigerHill.label));

    // 2. Singalila / Sandakphu seasonal + significant hazards -> compact Safety Advisory + full detail preserved
    const sandakphu = formatAccessWarningSummary({
      publicationStatus: 'publishable_with_advisory',
      publicAccessStatus: 'seasonal',
      travelAdvisoryStatus: 'significant_hazards',
      visitorInfo: {
        seasonalRestrictions: 'Closed June 16 to September 15 annually (Singalila National Park monsoon closure).'
      },
      safetyNotes: 'Mandatory Singalila NP forest permit, ID proof, registered guide, and Association 4x4.'
    });
    assert.equal(sandakphu.badgeLabel, 'Safety Advisory');
    assert.equal(sandakphu.level, 'hazard');
    assert.ok(sandakphu.detail.includes('June 16'));

    // 3. Senchal / Chatakpur / Mahananda WLS monsoon closure -> compact Restriction
    const chatakpur = formatAccessWarningSummary({
      publicationStatus: 'publishable_with_advisory',
      publicAccessStatus: 'seasonal',
      travelAdvisoryStatus: 'precautions_required',
      visitorInfo: {
        seasonalRestrictions: 'Closed June 15 to September 15 annually (Wildlife Sanctuary monsoon closure).'
      }
    });
    assert.equal(chatakpur.badgeLabel, 'Restriction');
    assert.equal(chatakpur.level, 'caution');

    // 4. Telkupi submerged temple (informational_only + restricted) -> Restricted Access
    const telkupi = formatAccessWarningSummary({
      publicationStatus: 'informational_only',
      publicAccessStatus: 'restricted',
      travelAdvisoryStatus: 'significant_hazards'
    });
    assert.equal(telkupi.badgeLabel, 'Restricted Access');
    assert.equal(telkupi.level, 'hazard');

    // 5. Informational site with unconfirmed access -> Access Unconfirmed
    const spring = formatAccessWarningSummary({
      publicationStatus: 'informational_only',
      publicAccessStatus: 'unconfirmed',
      travelAdvisoryStatus: 'insufficient_info'
    });
    assert.equal(spring.badgeLabel, 'Access Unconfirmed');
    assert.equal(spring.level, 'informational');

    // 6. Marble Lake open + significant hazard -> Safety Advisory
    const marble = formatAccessWarningSummary({
      publicationStatus: 'publishable_with_advisory',
      publicAccessStatus: 'open',
      travelAdvisoryStatus: 'significant_hazards',
      safetyNotes: 'Deep quarry water; swimming dangerous.'
    });
    assert.equal(marble.badgeLabel, 'Safety Advisory');

    // 7. Exclusions: routine weekly holidays, tea manufacturing dormancy, ordinary train booking, null/missing fields
    assert.equal(
      formatAccessWarningSummary({
        publicationStatus: 'publishable',
        publicAccessStatus: 'seasonal',
        travelAdvisoryStatus: 'none_identified',
        visitorInfo: { seasonalRestrictions: 'Closed Sundays & Mondays; active processing occurs mainly March–October.' }
      }),
      null
    );
    assert.equal(
      formatAccessWarningSummary({
        publicationStatus: 'publishable',
        publicAccessStatus: 'seasonal',
        travelAdvisoryStatus: 'none_identified',
        visitorInfo: { seasonalRestrictions: 'Active manufacturing closed roughly Nov–Feb; reserve factory tours ahead.' }
      }),
      null
    );
    assert.equal(
      formatAccessWarningSummary({
        publicationStatus: 'publishable',
        publicAccessStatus: 'permission_required',
        travelAdvisoryStatus: 'none_identified',
        visitorInfo: { requiredPermissions: 'Advance IRCTC reservation recommended up to 60 days ahead.' }
      }),
      null
    );
    assert.equal(formatAccessWarningSummary(null), null);
    assert.equal(formatAccessWarningSummary({}), null);
  });

  test('Detail-page restriction notes produce concise Note copy while external cards remain 100% badge-free', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const testsDir = path.dirname(fileURLToPath(import.meta.url));
    const srcDir = path.resolve(testsDir, '..', 'src');

    const tigerNote = formatAccessWarningSummary({
      publicAccessStatus: 'permission_required',
      visitorInfo: {
        requiredPermissions: 'Mandatory GTA online vehicle pass/token required for sunrise entry.'
      }
    });
    assert.equal(tigerNote.detailNote, 'Note: Vehicle pass required for regulated access.');

    const singalilaNote = formatAccessWarningSummary({
      publicAccessStatus: 'seasonal',
      travelAdvisoryStatus: 'significant_hazards',
      visitorInfo: {
        seasonalRestrictions: 'Closed during monsoon (Jun 16 - Sep 15).',
        requiredPermissions: 'Mandatory Singalila NP forest checkpost permit.'
      }
    });
    assert.equal(singalilaNote.detailNote, 'Note: Forest permit required. Seasonal closure applies.');

    const pujaOnlyNote = formatAccessWarningSummary({
      publicAccessStatus: 'seasonal',
      travelAdvisoryStatus: 'standard_caution',
      visitorInfo: {
        seasonalRestrictions: 'Open to visitors only during Durga Puja'
      }
    });
    assert.equal(pujaOnlyNote.detailNote, 'Note: Open to visitors only during Durga Puja.');

    const ppspNote = formatAccessWarningSummary({
      publicAccessStatus: 'permission_required',
      visitorInfo: {
        requiredPermissions: 'Prior permit required for restricted dam and plant zones.'
      }
    });
    assert.equal(ppspNote.detailNote, 'Note: Prior permission required.');

    const seasonalHazardNote = formatAccessWarningSummary({
      publicAccessStatus: 'seasonal',
      travelAdvisoryStatus: 'significant_hazards',
      visitorInfo: {
        seasonalRestrictions: 'Monsoon high current risk.'
      }
    });
    assert.equal(seasonalHazardNote.detailNote, 'Note: Seasonal safety restrictions apply.');

    const unconfirmedNote = formatAccessWarningSummary({
      publicationStatus: 'informational_only',
      publicAccessStatus: 'unconfirmed'
    });
    assert.equal(unconfirmedNote.detailNote, 'Note: Public access has not been confirmed.');

    const restrictedNote = formatAccessWarningSummary({
      publicAccessStatus: 'restricted'
    });
    assert.equal(restrictedNote.detailNote, 'Note: Public access is restricted.');

    const districtPlacesSrc = fs.readFileSync(path.join(srcDir, 'pages', 'DistrictPlaces.jsx'), 'utf8');
    const districtDetailSrc = fs.readFileSync(path.join(srcDir, 'pages', 'DistrictDetail.jsx'), 'utf8');
    const spotDetailSrc = fs.readFileSync(path.join(srcDir, 'pages', 'SpotDetail.jsx'), 'utf8');
    const noteComponentSrc = fs.readFileSync(
      path.join(srcDir, 'components', 'common', 'RestrictionBadge.jsx'),
      'utf8'
    );

    assert.equal(/RestrictionBadge|formatAccessWarningSummary|restriction-badge/.test(districtPlacesSrc), false);
    assert.equal(/RestrictionBadge|formatAccessWarningSummary|restriction-badge/.test(districtDetailSrc), false);
    assert.equal(/id="sd-top-advisory"|sd-alert/.test(spotDetailSrc), false);
    assert.equal(/id="sd-restriction-note"/.test(spotDetailSrc), true);
    assert.equal(spotDetailSrc.includes('className="sd-nearby-item"'), true);
    const nearbySlice = spotDetailSrc.slice(spotDetailSrc.indexOf('id="sd-nearby"'));
    assert.equal(/RestrictionBadge|formatAccessWarningSummary/.test(nearbySlice), false);
    assert.equal(noteComponentSrc.includes('sd-restriction-note'), true);
  });

  test('Global responsive destination grid (5/4/3/3/3) and non-overlapping .dpl-media-badges contract are intact', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const testsDir = path.dirname(fileURLToPath(import.meta.url));
    const frontendDir = path.resolve(testsDir, '..');
    const districtPlacesSrc = fs.readFileSync(
      path.join(frontendDir, 'src', 'pages', 'DistrictPlaces.jsx'),
      'utf8'
    );
    const districtsCss = fs.readFileSync(path.join(frontendDir, 'districts.css'), 'utf8');

    // Shared listing component wraps media overlay badges in flex-wrap .dpl-media-badges without spot hardcoding
    assert.equal(districtPlacesSrc.includes('className="attractions-grid dpl-spots-grid"'), true);
    assert.equal(districtPlacesSrc.includes('className="attraction-card dpl-spot-card"'), true);
    assert.equal(districtPlacesSrc.includes('className="attraction-media dpl-spot-media"'), true);
    assert.equal(districtPlacesSrc.includes('className="dpl-media-badges"'), true);
    assert.equal(/chatakpur/i.test(districtPlacesSrc), false);
    assert.equal(/chatakpur/i.test(districtsCss), false);

    // Media overlay badge container prevents absolute collision on narrow & 3-col cards
    assert.match(districtsCss, /\.dpl-media-badges\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-wrap:\s*wrap;/);
    assert.match(
      districtsCss,
      /\.dpl-media-badges\s+\.attraction-category-badge,\s*\.dpl-media-badges\s+\.dpl-offbeat-badge\s*\{[\s\S]*?position:\s*static;/
    );

    // Mandatory breakpoints: 3 cols (<992px mobile & tablet), 3 cols (992px), 4 cols (1200px), 5 cols (1440px+)
    assert.match(
      districtsCss,
      /\.dpl-results-section\s+\.attractions-grid\.dpl-spots-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/
    );
    assert.match(
      districtsCss,
      /@media\s*\(min-width:\s*576px\)\s*\{[\s\S]*?\.dpl-results-section\s+\.attractions-grid\.dpl-spots-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/
    );
    assert.match(
      districtsCss,
      /@media\s*\(min-width:\s*992px\)\s*\{[\s\S]*?\.dpl-results-section\s+\.attractions-grid\.dpl-spots-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/
    );
    assert.match(
      districtsCss,
      /@media\s*\(min-width:\s*1200px\)\s*\{[\s\S]*?\.dpl-results-section\s+\.attractions-grid\.dpl-spots-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/
    );
    assert.match(
      districtsCss,
      /@media\s*\(min-width:\s*1440px\)\s*\{[\s\S]*?\.dpl-results-section\s+\.attractions-grid\.dpl-spots-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\);/
    );
  });

  test('Visibility partition excludes informational_only and unpublished statuses from ordinary cards', () => {
    const sample = [
      { id: 1, slug: 'open-spot', name: 'Open Spot', publicationStatus: 'publishable' },
      { id: 2, slug: 'advisory-spot', name: 'Advisory Spot', publicationStatus: 'publishable_with_advisory', travelAdvisoryStatus: 'significant_hazards' },
      { id: 3, slug: 'info-spot', name: 'Info Only Spot', publicationStatus: 'informational_only', publicAccessStatus: 'unconfirmed' },
      { id: 4, slug: 'pending-spot', name: 'Pending Spot', publicationStatus: 'pending_verification' }
    ];

    assert.equal(isVisitablePublicPlace(sample[0]), true);
    assert.equal(isVisitablePublicPlace(sample[1]), true);
    assert.equal(isVisitablePublicPlace(sample[2]), false);
    assert.equal(isVisitablePublicPlace(sample[3]), false);

    const { visitablePlaces, informationalPlaces } = partitionDistrictPlacesByVisibility(sample, [
      { id: 3, slug: 'info-spot', name: 'Info Only Spot', publicationStatus: 'informational_only' },
      { id: 5, slug: 'extra-info', name: 'Extra Info', publicationStatus: 'informational_only' }
    ]);
    assert.deepEqual(visitablePlaces.map((p) => p.slug), ['open-spot', 'advisory-spot']);
    assert.deepEqual(informationalPlaces.map((p) => p.slug), ['info-spot', 'extra-info']);
  });
});
