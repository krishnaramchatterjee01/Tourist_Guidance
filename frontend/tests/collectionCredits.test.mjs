import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Curated Collection Image Attribution Integration', () => {
  test('api.js exposes getCollectionItemCredits targeting /credits/collection-items', () => {
    const apiSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'services', 'api.js'), 'utf8');
    assert.match(apiSrc, /export async function getCollectionItemCredits/);
    assert.match(apiSrc, /request\('\/credits\/collection-items'/);
  });

  test('Credits.jsx preserves Homepage Discovery credits and renders curated collection credits with attribution links', () => {
    const creditsSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Credits.jsx'), 'utf8');
    assert.match(creditsSrc, /discoveryImageCredits\.json/);
    assert.match(creditsSrc, /attributionChain/);
    assert.match(creditsSrc, /getCollectionItemCredits/);
    assert.match(creditsSrc, /Curated Collection Image Credits/);
    assert.match(creditsSrc, /entry\.sourcePageUrl/);
    assert.match(creditsSrc, /entry\.licenseUrl/);
    assert.match(creditsSrc, /entry\.creator/);
    assert.match(creditsSrc, /entry\.verifiedAt/);
    assert.match(creditsSrc, /referrerPolicy="no-referrer"/);
  });

  test('TopPlaces.jsx and TravelDiariesSection.jsx pass attribution metadata through SmartImage', () => {
    const topPlacesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'TopPlaces.jsx'), 'utf8');
    assert.match(topPlacesSrc, /photographer=\{item\.photographer\}/);
    assert.match(topPlacesSrc, /license=\{item\.license\}/);
    assert.match(topPlacesSrc, /attribution=\{item\.attribution\}/);
    assert.match(topPlacesSrc, /sourcePageUrl=\{item\.sourcePageUrl\}/);

    const diariesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'TravelDiariesSection.jsx'), 'utf8');
    assert.match(diariesSrc, /getEntityImageProps\(item\)/);
  });
});
