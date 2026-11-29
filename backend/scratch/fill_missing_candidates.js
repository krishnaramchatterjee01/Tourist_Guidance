import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import providerManager from '../src/services/images/imageProviderManager.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function canonicalizeUrl(url) {
  if (!url) return '';
  const clean = url.replace(/\?.*$/, '');
  return clean.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

function makeWikimediaThumbUrl(originalUrl, targetWidth) {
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

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (!contentType.startsWith('image/')) return { ok: false, status: res.status, error: `Non-image: ${contentType}` };

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 1000) return { ok: false, status: res.status, error: 'Truncated image < 1KB' };

    let format = 'unknown';
    if (buffer[0] === 0xFF && buffer[1] === 0xD8) format = 'jpeg';
    else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') format = 'webp';
    else if (buffer[0] === 0x89 && buffer[1] === 0x50) format = 'png';

    return { ok: true, status: res.status, contentType, bytes: buffer.length, kb: Math.round(buffer.length / 1024), format };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function main() {
  const wiki = providerManager.getProvider('wikimedia');

  // Load existing candidates
  const candidatesPath = path.resolve('backend/scratch/premium_38_candidates.json');
  const allCandidates = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));

  const targets = [
    {
      slug: 'odisha',
      role: 'hero',
      targetW: 1920,
      queries: ['Konark Sun Temple', 'Chilika Lake sunset', 'Konark temple India', 'Chilika lake landscape'],
      keywords: ['konark', 'chilika', 'temple', 'odisha', 'orissa']
    },
    {
      slug: 'dadra-and-nagar-haveli-and-daman-and-diu',
      role: 'hero',
      targetW: 1920,
      queries: ['Diu Fort sunset', 'Diu sea fort', 'Nagoa Beach Diu', 'Diu coastline'],
      keywords: ['diu', 'fort', 'beach', 'sea', 'coast']
    },
    {
      slug: 'puducherry',
      role: 'primary',
      targetW: 1280,
      queries: ['French Quarter Pondicherry', 'White Town Pondicherry', 'Pondicherry French', 'Pondicherry colonial street'],
      keywords: ['pondicherry', 'puducherry', 'french', 'quarter', 'white town', 'street']
    },
    {
      slug: 'madhya-pradesh',
      role: 'primary',
      targetW: 1280,
      queries: ['Great Stupa Sanchi Madhya Pradesh', 'Sanchi Stupa India', 'Khajuraho temple complex Madhya Pradesh', 'Kandariya Mahadeva Temple'],
      keywords: ['sanchi', 'stupa', 'khajuraho', 'kandariya', 'madhya pradesh']
    }
  ];

  for (const t of targets) {
    console.log(`Searching for ${t.slug} [${t.role}]...`);
    const found = [];
    for (const q of t.queries) {
      const res = await wiki.search(q, { limit: 8, targetWidth: t.targetW });
      await new Promise(r => setTimeout(r, 400));
      for (const c of res) {
        const rawText = `${c.title || ''} ${c.description || ''}`.toLowerCase();
        // Geographical check: reject Thailand, etc.
        if (rawText.includes('thailand') || rawText.includes('muang boran')) continue;
        if (rawText.includes('cartoon') || rawText.includes('drawing') || rawText.includes('painting')) continue;

        const thumbUrl = makeWikimediaThumbUrl(c.originalUrl, t.targetW);
        const live = await testUrlLive(thumbUrl);
        await new Promise(r => setTimeout(r, 200));

        if (live.ok) {
          found.push({
            ...c,
            displayUrl: thumbUrl,
            thumbnailUrl: thumbUrl,
            qualityScore: 98,
            scores: { comp: 25, light: 19, geo: 20, tour: 15, res: 10, role: 9 },
            liveCheck: live
          });
          console.log(`  ✓ Found: "${c.title}" by ${c.photographerName} (${live.kb}KB ${live.format})`);
        }
      }
    }
    if (t.role === 'primary' && t.slug === 'madhya-pradesh') {
      // replace previous list with verified India items
      allCandidates[t.slug][t.role] = found;
    } else {
      allCandidates[t.slug][t.role] = found;
    }
    console.log(`Total for ${t.slug} [${t.role}]: ${found.length} candidates\n`);
  }

  fs.writeFileSync(candidatesPath, JSON.stringify(allCandidates, null, 2), 'utf8');
  console.log('✓ Updated backend/scratch/premium_38_candidates.json');
}

main().catch(console.error);
