// Offline projections only. Run directly with Node 24 from the repository root.
const test = require('node:test');
const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { loadManifest } = require('../../../src/ctdms/manifestLoader.js');
const { serializePlace } = require('../../../src/utils/serializer.js');
const { extractTransportItems } = require('../../../../frontend/src/utils/spotDetailViewModel.js');

// Substitute only the planner's two repository reads. No connection or driver.
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== './ctdmsRepository.js' || !context.parentURL.endsWith('/dryRunPlanner.js')) {
      return next(specifier, context);
    }
    const source = `export * from '${new URL(specifier, context.parentURL)}';
      export const fetchDistrictContext = fixture => fixture;
      export const computeDatabaseFingerprint = () => ({ fingerprintSha256: 'SYNTHETIC' });`;
    return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
  }
});
const { generateDryRunPlan } = require('../../../src/ctdms/dryRunPlanner.js');
hook.deregister();

for (const district of ['kalimpong', 'jalpaiguri', 'alipurduar']) {
  test(district + ' preserves approach mode, nearby identity and public link notes', async () => {
    const input = loadManifest(
      `backend/database/research/batch-01-development/${district}/${district}.development-manifest.json`
    );
    const seeds = input.legacyReconciliation.map(x => ({
      id: x.existingDbPlaceId, source_id: x.sourceId, name: x.slug,
      slug: 'retained-' + x.slug, district_id: input.districtIdExpected
    }));
    const fixture = {
      state: { id: 28 }, district: { id: input.districtIdExpected, slug: district },
      districtPlaces: seeds, allPlaceIdentities: seeds
    };
    const options = { targetDatabase: 'explore_india_offline_dry_run_test', manifestLoaded: input };
    const guarded = await generateDryRunPlan(fixture, options);
    assert.deepEqual(guarded.places.filter(x => x.operation === 'BLOCKED').map(x => x.existingId),
      seeds.map(x => x.id).filter(id => [3, 34, 35].includes(id)));
    const plan = await generateDryRunPlan(fixture, { ...options, allowProtectedLegacyIdsInTest: true });
    assert.equal(plan.canApply, true);
    const retained = new Map(plan.places.map(x => [x.slug, x.fields.slug]));
    for (const op of plan.places) {
      const src = input.datasets.destinations.find(x => x.sourceId === op.sourceId);
      const dto = serializePlace({
        ...op.fields, transport_info_json: JSON.stringify(op.fields.transport_info_json),
        nearby_attractions_json: JSON.stringify(op.fields.nearby_attractions_json)
      });
      assert.deepEqual(dto.nearbyAttractions, src.nearbyAttractionSlugs.map(slug => retained.get(slug)));
      if (typeof src.transportInfo === 'string') {
        assert.deepEqual(extractTransportItems(dto),
          [{ key: 'lastMileRoute', label: 'Approach Route', value: src.transportInfo.trim() }]);
      }
      for (const link of op.desiredStayLinks) {
        const r = input.datasets.distances.find(x => x.destinationSlug === src.slug &&
          x.accommodationSourceId === link.accommodationSourceId);
        assert.equal(link.distance_km, r.roadDistanceKm);
        if (r.travelMode === 'unknown') assert.equal(link.distance_notes, null);
        if (r.travelMode === 'trek_only_final_segment') assert.match(link.distance_notes, /trek/i);
      }
    }
  });
}
