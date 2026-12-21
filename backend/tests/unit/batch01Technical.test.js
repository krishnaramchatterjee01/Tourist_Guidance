// Run from repository root with node --permission --allow-fs-read=backend backend/tests/unit/batch01Technical.test.js
import { DEFAULT_DISTRICT_BBOXES } from '../../src/ctdms/schemaValidator.js';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { validateBatch01 } from '../../scripts/validateBatch01Datasets.js';
import { reconcileManifestWithDb } from '../../src/ctdms/reconciliationEngine.js';
import fs from 'node:fs';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {loadManifest} from '../../src/ctdms/manifestLoader.js';import {validateLoadedDataset} from '../../src/ctdms/schemaValidator.js';import {evaluateCimsCandidateCompatibility as assess} from '../../src/ctdms/cimsCompatibility.js';
const b='backend/database/research/batch-01-reconciled', ds=['kalimpong','jalpaiguri','alipurduar'],read=f=>JSON.parse(fs.readFileSync(b+'/'+f)), sha=v=>crypto.createHash('sha256').update(v).digest('hex'),load=d=>loadManifest(b+'/'+d+'/'+d+'.reconciled-manifest.json');

const t=b.replace('reconciled','technical');
const technical=d=>loadManifest(t+'/'+d+'.technical-manifest.json');
const original=(d,k)=>JSON.parse(fs.readFileSync(b.replace('-reconciled','')+'/'+d+'/'+d+'-'+k+'.json'));
const unique=a=>assert.equal(new Set(a).size,a.length);
const sum=(a,p)=>a.filter(p).length;
test('pinned handoff and full inventory',()=>{
 const pin='sha256-output-manifest.json';
 assert.equal(sha(fs.readFileSync(b+'/'+pin)),'cf1d7e557abc57dc083a1b7814fdba827365e7b7cf4102ecc34fa666c67fc37d');
 const {files}=read(pin);
 assert.equal(files.length,37);
 const paths=files.map(f=>f.relativePath);
 assert.deepEqual(fs.readdirSync(b,{recursive:true}).filter(f=>fs.statSync(b+'/'+f).isFile()).map(f=>f.replaceAll('\\','/')).sort(),[pin,...paths].sort());
 for(const f of files){
  const buf=fs.readFileSync(b+'/'+f.relativePath);
  assert.equal(buf.length,f.bytes);
  assert.equal(sha(buf),f.sha256);
 }
});
test('both mandatory references, no report writes, malformed, absent and colliding evidence',ctx=>{
 const real=fs.readFileSync;
 const write=ctx.mock.method(fs,'writeFileSync',()=>assert.fail('unexpected write'));
 let mode='',ref='';
 ctx.mock.method(fs,'readFileSync',(file,...args)=>{
  if(ref&&String(file).replaceAll('\\','/').endsWith(ref)){
   if(mode==='missing')throw Error('missing');
   return mode==='empty'?'[]':'[{"slug":"deolo-hill"}]';
  }
  return real(file,...args);
 });
 assert.equal(validateBatch01().valid,true);
 for(const d of ['purulia','darjeeling']){
  ref='/'+d+'/'+d+'-tourist-spots.json';
  for(mode of ['missing','empty','collision']){
   const r=validateBatch01();
   assert.equal(r.valid,false);
   if(mode==='collision')assert.ok(r.errors.some(x=>x.includes('collides with existing district '+d)));
  }
 }
 assert.equal(write.mock.callCount(),0);
});
test('Mangal name only, preserving style rejection',()=>{
 const x=load(ds[0]).datasets.imageCandidates.find(c=>c.destinationSlug==='mangal-dham');
 const quality=title=>assess({...x,commonsTitle:title},{districtName:'Kalimpong'});
 assert.ok(quality(x.commonsTitle).compatible);
 for(const term of ['manga','MANGA_art','manga-style','mangaka','cartoon','anime','comic','sketch']){
  const r=quality('Mangal Dham Temple Kalimpong '+term+'.jpg');
  assert.equal(r.compatible,false);
  assert.match(r.errors.join(' '),/Non-photorealistic/);
 }
 assert.equal(assess({...x,license:'all rights reserved'}).compatible,false);
});
test('95 distinct destinations, image partition and 51 CIMS metadata decisions',()=>{
 const all=ds.map(d=>load(d).datasets),spots=all.flatMap(x=>x.destinations);
 for(const k of ['sourceId','slug'])unique(spots.map(x=>x[k]));
 unique(all.flatMap(x=>x.accommodations.map(a=>a.sourceId)));
 const pics=all.flatMap(x=>x.imageCandidates);
 assert.equal(pics.length,51);
 unique(pics.map(c=>c.commonsTitle.replaceAll('_',' ').toLowerCase()));
 unique(pics.map(c=>c.candidateDisplayUrl.split('?')[0]));
 for(const c of pics){
  const x=spots.find(x=>x.slug===c.destinationSlug);
  assert.equal(x.sourceId,c.destinationSourceId);
  assert.equal(c.imageSource,'Wikimedia Commons');
  assert.equal(new URL(c.sourcePageUrl).hostname,'commons.wikimedia.org');
  const normalize=s=>decodeURIComponent(s).replaceAll('_',' ').normalize('NFC');
  assert.ok(normalize(c.sourcePageUrl).includes(normalize(c.commonsTitle)));
  assert.ok(normalize(c.candidateDisplayUrl).includes(normalize(c.commonsTitle).replace(/^File:/,'')));
  assert.ok(['thumb.wikimedia.org','upload.wikimedia.org'].includes(new URL(c.candidateDisplayUrl).hostname));
  assert.ok(c.photographer&&c.license&&assess(c,{districtName:x.districtSlug}).compatible,c.destinationSlug);
 }
 const backlog=read('image-candidate-and-licensing-register.json').backlog;
 assert.deepEqual([...pics,...backlog].map(x=>x.destinationSlug).sort(),spots.map(x=>x.slug).sort());
 assert.ok(!pics.some(x=>['lava','jayanti-river-mahakal-cave'].includes(x.destinationSlug)));
 assert.ok(pics.some(x=>x.destinationSlug==='lava-monastery'));
});
const hook=registerHooks({resolve(id,ctx,next){
 if(id==='./ctdmsRepository.js'&&ctx.parentURL.endsWith('/dryRunPlanner.js')){
  const original=new URL(id,ctx.parentURL).href;
  const stub='export * from '+JSON.stringify(original)+';export const fetchDistrictContext=x=>x,computeDatabaseFingerprint=()=>({fingerprintSha256:"SYNTHETIC"})';
  return {url:'data:text/javascript,'+encodeURIComponent(stub),shortCircuit:true};
 }
 return next(id,ctx);
}});
const {generateDryRunPlan}=await import('../../src/ctdms/dryRunPlanner.js');
hook.deregister();
for(const [i,d] of ds.entries()){
 test(d+' strict raw, reconciled and technical validation',()=>{
  const l=load(d),tech=technical(d),{destinations:s,accommodations:a,distances:r}=l.datasets;
  const validate=x=>validateLoadedDataset(x,{legacyCompatibilityMode:false});
  const raw={destinations:original(d,'destinations').destinations,accommodations:original(d,'accommodations').accommodations,distances:original(d,'distances').distances,imageCandidates:original(d,'image-candidates').candidates,sources:original(d,'source-register').sources};
  assert.equal(validate({...l,datasets:raw}).errors.length,[452,218,148][i]);
  for(const v of [l,tech]){
   assert.deepEqual(validate(v).errors,[]);
   assert.deepEqual(validate(v).warnings,[]);
   assert.equal(v.policyFlags.activateCimsMappings,false);
   assert.equal(v.policyFlags.allowProtectedLegacyIdsInTest,undefined);
  }
  const keys=x=>x.map(y=>[y.sourceId,y.slug,y.existingDbPlaceId]).sort();
  assert.deepEqual(keys(s),keys(raw.destinations));
  assert.deepEqual(keys(s),keys(tech.datasets.destinations));
  assert.deepEqual(keys(a),keys(raw.accommodations));
  assert.deepEqual(tech.datasets.accommodations,a.map(x=>x.sourceId==='acc-apd-hollong-bungalow'?{...x,directionsEnabled:false}:x));
  const box=DEFAULT_DISTRICT_BBOXES[d];
  for(const x of [...tech.datasets.destinations,...tech.datasets.accommodations]){
   if(x.operationalStatus && x.operationalStatus!=='verified_operational')assert.equal(x.directionsEnabled,false);
   if(x.latitude===null)continue;
   assert.ok(x.latitude>=box.minLat && x.latitude<=box.maxLat && x.longitude>=box.minLon && x.longitude<=box.maxLon,x.sourceId);
  }
  assert.deepEqual([s.length,a.length,r.length,sum(s,x=>x.isTopRated),sum(s,x=>x.isOffbeat),...['publishable','publishable_with_advisory','informational_only'].map(k=>sum(s,x=>x.publicationStatus===k)),sum(s,x=>x.latitude!==null),sum(a,x=>x.latitude===null)],[[53,11,126,15,38,24,27,2,20,4],[25,9,61,10,15,10,15,0,13,1],[17,6,40,6,11,1,15,1,8,1]][i]);
  for(const x of [...s,...a]){
   if(x.latitude===null){assert.equal(x.longitude,null);assert.equal(x.directionsEnabled,false)}
   else assert.ok(Number.isFinite(x.latitude)&&Number.isFinite(x.longitude));
  }
  for(const x of tech.datasets.destinations){
   if(x.publicAccessStatus!=='open'||x.publicationStatus==='informational_only')assert.equal(x.directionsEnabled,false);
   assert.ok(x.isOffbeat!==x.isTopRated&&x.ratingValue===null);
   if(x.publicationStatus==='publishable')assert.ok(x.publicAccessStatus==='open'&&x.travelAdvisoryStatus==='none_identified');
  }
  const links=r.map(x=>x.destinationSlug+'|'+x.accommodationSourceId);
  unique(links);
  assert.deepEqual(links.sort(),s.flatMap(x=>x.accommodationIds.map(id=>x.slug+'|'+id)).sort());
  for(const row of r){
   if(row.verificationStatus!=='verified_osrm_road_driving')assert.equal(row.roadDistanceKm,null);
   else assert.ok(Number.isFinite(row.roadDistanceKm)&&row.roadDistanceKm>=0);
  }
 });
 test(d+' synthetic legacy fencing and planner',async()=>{
  const l=technical(d);
  const seeds=l.datasets.destinations.filter(x=>x.existingDbPlaceId).map(x=>({id:x.existingDbPlaceId,slug:({34:'murti-river-chapramari-wildlife-sanctuary',35:'samsing-suntalekhola'})[x.existingDbPlaceId]||x.slug,district_id:l.districtIdExpected,name:x.name}));
  assert.deepEqual(seeds.map(x=>x.id).sort(),[[41,42,43,44],[33,34,35,36],[1,2,3,4]][i]);
  const ctx={state:{id:1,slug:'west-bengal'},district:{id:l.districtIdExpected,slug:d},districtPlaces:seeds,allPlaceIdentities:seeds};
  const rec=reconcileManifestWithDb(l,ctx);
  assert.equal(sum(rec.destinationResults,x=>x.blocked),[0,2,1][i]);
  const plan=()=>generateDryRunPlan(ctx,{targetDatabase:'explore_india_synthetic_test',manifestLoaded:l,allowProtectedLegacyIdsInTest:true});
  const p=await plan();
  assert.equal(p.planHash,(await plan()).planHash);
  assert.equal(p.summaryCounts.addedPlaces,[49,21,13][i]);
  assert.equal(p.summaryCounts.updatedPlaces,4);
  for(const x of p.places.filter(x=>x.existingId))assert.equal(x.fields.slug,seeds.find(y=>y.id===x.existingId).slug);
  assert.equal(p.places.flatMap(x=>x.desiredStayLinks).length,l.datasets.distances.length);
  assert.ok(p.cimsStaging.every(x=>x.decision==='STAGED_ONLY_NO_CIMS_MUTATION'));
  for(const rule of l.datasets.reconciliationRules.specialBoundaryResolutions.filter(x=>x.slug&&x.excludedFrom===d)){
   const bad=structuredClone(l);bad.datasets.destinations[0].slug=rule.slug;
   assert.ok(reconcileManifestWithDb(bad,ctx).destinationResults[0].conflicts.some(c=>c.code==='RECONCILIATION_RULE_EXCLUDED'));
  }
 });
}
