import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';
import providerManager from '../src/services/images/imageProviderManager.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function canonicalizeUrl(url) {
  if (!url) return '';
  const clean = url.replace(/\?.*$/, '');
  return clean.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

function makeWikimediaThumbUrl(originalUrl, targetWidth = 1280) {
  const clean = originalUrl.replace(/\?.*$/, '');
  const parts = clean.split('/');
  const filename = parts[parts.length - 1];
  if (!clean.includes('/commons/')) return clean;

  if (clean.includes('/commons/thumb/')) {
    return clean.replace(/\/(\d+px-[^/]+)$/, `/${targetWidth}px-$1`);
  }
  const baseThumb = clean.replace('/commons/', '/commons/thumb/');
  return `${baseThumb}/${targetWidth}px-${filename}`;
}

async function testUrlLive(url) {
  if (!url) return { ok: false, error: 'Empty URL' };
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      }
    });
    clearTimeout(timeoutId);

    if (res.status === 429) {
      await new Promise(r => setTimeout(r, 2500));
      return testUrlLive(url);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (!contentType.startsWith('image/')) return { ok: false, status: res.status, error: `Non-image: ${contentType}` };

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 5000) return { ok: false, status: res.status, error: 'Truncated image < 5KB' };

    let format = 'unknown';
    if (buffer[0] === 0xFF && buffer[1] === 0xD8) format = 'jpeg';
    else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') format = 'webp';
    else if (buffer[0] === 0x89 && buffer[1] === 0x50) format = 'png';

    return { ok: true, status: res.status, contentType, bytes: buffer.length, kb: Math.round(buffer.length / 1024), format };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function evaluateDistrictCandidate(cand, districtName, stateName) {
  const rawText = `${cand.title || ''} ${cand.description || ''} ${cand.altText || ''}`.toLowerCase();

  // Strict Rejection Gate
  const rejectWords = [
    'drawing', 'painting', 'sketch', 'cartoon', 'anime', 'cgi', '3d render',
    'illustration', 'clipart', 'vector', 'model', 'render', 'map', 'diagram',
    'coat of arms', 'seal', 'flag', 'logo', 'police', 'collectorate', 'office building',
    'road sign', 'bus stand', 'railway station platform', 'train engine', 'accident',
    'panoramio upload', 'stamp', 'postage', 'census'
  ];
  for (const w of rejectWords) {
    if (rawText.includes(w)) {
      return { eligible: false, reason: `Rejected keyword: ${w}`, score: 0 };
    }
  }

  // Geographical Accuracy (30 pts)
  let geoScore = 15;
  const dNorm = districtName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const sNorm = stateName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const rawNorm = rawText.replace(/[^a-z0-9]/g, '');

  if (rawNorm.includes(dNorm)) geoScore += 10;
  if (rawNorm.includes(sNorm)) geoScore += 5;
  geoScore = Math.min(30, geoScore);

  // Tourism Relevance (20 pts)
  let tourScore = 12;
  const tourKeywords = [
    'waterfall', 'falls', 'river', 'lake', 'temple', 'fort', 'palace',
    'beach', 'hills', 'valley', 'mountain', 'ghat', 'scenic', 'monument',
    'heritage', 'wildlife', 'sanctuary', 'national park', 'garden', 'dam'
  ];
  for (const kw of tourKeywords) {
    if (rawText.includes(kw)) {
      tourScore += 4;
      break;
    }
  }
  tourScore = Math.min(20, tourScore);

  // Cinematic Composition (20 pts)
  let compScore = 15;
  if (cand.width >= 1920 && (cand.width / (cand.height || 1)) >= 1.3) compScore += 5;
  else if (cand.width >= 1200) compScore += 3;
  compScore = Math.min(20, compScore);

  // Sharpness and Resolution (15 pts)
  let resScore = 8;
  if (cand.width >= 3000) resScore = 15;
  else if (cand.width >= 2000) resScore = 13;
  else if (cand.width >= 1200) resScore = 10;

  // Lighting and Natural Colors (10 pts)
  let lightScore = 7;
  const lightKeywords = ['sunset', 'sunrise', 'golden', 'twilight', 'clear sky', 'blue sky', 'sunlight', 'morning', 'evening'];
  for (const lk of lightKeywords) {
    if (rawText.includes(lk)) {
      lightScore += 3;
      break;
    }
  }
  lightScore = Math.min(10, lightScore);

  // Role Suitability (5 pts)
  let roleScore = 5;

  const totalScore = geoScore + tourScore + compScore + resScore + lightScore + roleScore;
  return {
    eligible: totalScore >= 75,
    score: totalScore,
    breakdown: { geo: geoScore, tour: tourScore, comp: compScore, res: resScore, light: lightScore, role: roleScore }
  };
}

async function testGoa() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');

  const [districts] = await pool.query(`
    SELECT d.id, d.name, d.slug, s.name as state_name
    FROM districts d
    JOIN states s ON d.state_id = s.id
    WHERE s.slug = 'goa'
  `);

  console.log(`Testing discovery for ${districts.length} Goa districts...`);

  for (const d of districts) {
    console.log(`\n--- District: ${d.name} (${d.state_name}) ---`);
    const queries = [
      `${d.name} Goa beach OR fort OR temple`,
      `${d.name} Goa landscape`,
      `${d.name} Goa tourism`
    ];

    let best = null;

    for (const q of queries) {
      const cands = await wiki.search(q, { limit: 5, targetWidth: 1280 });
      await new Promise(r => setTimeout(r, 300));

      for (const c of cands) {
        const evalRes = evaluateDistrictCandidate(c, d.name, d.state_name);
        if (!evalRes.eligible) continue;

        const thumbUrl = makeWikimediaThumbUrl(c.originalUrl, 1280);
        const live = await testUrlLive(thumbUrl);
        await new Promise(r => setTimeout(r, 200));

        if (live.ok) {
          if (!best || evalRes.score > best.score) {
            best = {
              candidate: c,
              thumbUrl,
              score: evalRes.score,
              live
            };
          }
        }
      }
      if (best && best.score >= 90) break;
    }

    if (best) {
      console.log(`  ✓ Best candidate: "${best.candidate.title}" by ${best.candidate.photographerName} [QS: ${best.score}, ${best.live.kb}KB ${best.live.format}]`);
      console.log(`    Thumb URL: ${best.thumbUrl}`);
    } else {
      console.log(`  ❌ No candidate found.`);
    }
  }

  await closePool();
}

testGoa().catch(console.error);
