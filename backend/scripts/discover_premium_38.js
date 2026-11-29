import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import providerManager from '../src/services/images/imageProviderManager.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function canonicalizeUrl(url) {
  if (!url) return '';
  // strip query parameters before forming thumb URLs
  const clean = url.replace(/\?.*$/, '');
  return clean.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

function makeWikimediaThumbUrl(originalUrl, targetWidth) {
  const clean = originalUrl.replace(/\?.*$/, '');
  // Extract filename
  const parts = clean.split('/');
  const filename = parts[parts.length - 1];
  if (!clean.includes('/commons/')) return clean;

  if (clean.includes('/commons/thumb/')) {
    // replace existing thumb width
    return clean.replace(/\/(\d+px-[^/]+)$/, `/${targetWidth}px-$1`);
  }

  // Insert /thumb/ into path and append targetWidth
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

// 100-Point Rubric Evaluation Engine
function evaluateCandidate(cand, role, targetSpec) {
  const rawText = `${cand.title || ''} ${cand.description || ''} ${cand.altText || ''}`.toLowerCase();

  // Strict Photorealism Check
  const rejectWords = ['drawing', 'painting', 'sketch', 'cartoon', 'anime', 'cgi', '3d render', 'illustration', 'clipart', 'vector', 'model', 'render'];
  for (const w of rejectWords) {
    if (rawText.includes(w)) {
      return { eligible: false, reason: `Non-photorealistic term detected: ${w}`, score: 0 };
    }
  }

  // 1. Cinematic Composition (25 pts)
  let compScore = 20;
  if (role === 'hero') {
    if (rawText.includes('panorama') || rawText.includes('panoramic') || rawText.includes('wide') || rawText.includes('landscape') || rawText.includes('view')) {
      compScore += 5;
    } else if (cand.width >= 2000 && (cand.width / cand.height) >= 1.4) {
      compScore += 4;
    }
  } else {
    // Card
    if (rawText.includes('facade') || rawText.includes('front') || rawText.includes('temple') || rawText.includes('chariot') || rawText.includes('gate') || rawText.includes('houseboat')) {
      compScore += 5;
    } else if (cand.width >= 1200) {
      compScore += 4;
    }
  }
  compScore = Math.min(25, compScore);

  // 2. Natural Color Grading & Lighting (20 pts)
  let lightScore = 16;
  if (rawText.includes('sunset') || rawText.includes('sunrise') || rawText.includes('golden') || rawText.includes('twilight') || rawText.includes('evening') || rawText.includes('morning')) {
    lightScore += 4;
  } else if (rawText.includes('sunlight') || rawText.includes('daylight') || rawText.includes('clear')) {
    lightScore += 3;
  }
  lightScore = Math.min(20, lightScore);

  // 3. Geographical Authenticity (20 pts)
  let geoScore = 15;
  const keywords = targetSpec.keywords || [];
  const matched = keywords.filter(k => rawText.includes(k.toLowerCase()));
  if (matched.length >= 2) geoScore = 20;
  else if (matched.length === 1) geoScore = 18;

  // 4. Tourism Attractiveness (15 pts)
  let tourScore = 12;
  if (matched.length > 0) tourScore += 3;

  // 5. Resolution & Sharpness (10 pts)
  let resScore = 6;
  if (cand.width >= 3000) resScore = 10;
  else if (cand.width >= 2000) resScore = 9;
  else if (cand.width >= 1200) resScore = 8;

  // 6. Role Suitability (10 pts)
  let roleScore = 8;
  const aspect = cand.width > 0 && cand.height > 0 ? cand.width / cand.height : 1.5;
  if (role === 'hero' && aspect >= 1.4) roleScore = 10;
  else if (role === 'primary' && aspect >= 1.2 && aspect <= 1.8) roleScore = 10;

  const totalScore = compScore + lightScore + geoScore + tourScore + resScore + roleScore;

  return {
    eligible: true,
    score: totalScore,
    breakdown: { comp: compScore, light: lightScore, geo: geoScore, tour: tourScore, res: resScore, role: roleScore },
    matchedKeywords: matched
  };
}

const SPECIFICATIONS = {
  'andhra-pradesh': {
    primary: {
      location: 'Araku Valley Green Hills',
      keywords: ['araku', 'valley', 'hills', 'andhra'],
      queries: ['Araku Valley hills', 'Araku Valley landscape', 'Araku Valley coffee']
    },
    hero: {
      location: 'Gandikota Gorge / Grand Canyon of India',
      keywords: ['gandikota', 'gorge', 'canyon', 'pennar', 'andhra'],
      queries: ['Gandikota canyon panorama', 'Gandikota gorge sunset', 'Gandikota Pennar river']
    }
  },
  'goa': {
    primary: {
      location: 'Palolem Beach Coconut Palm Coastline',
      keywords: ['palolem', 'beach', 'goa', 'palms'],
      queries: ['Palolem Beach sunset Goa', 'Palolem Beach palm trees', 'Goa beach coconut palms']
    },
    hero: {
      location: 'Panoramic Goan Coastline & Beach',
      keywords: ['goa', 'beach', 'sunset', 'coast', 'ocean'],
      queries: ['Goa beach sunset panorama', 'Palolem beach panorama', 'Agonda beach Goa sunset', 'Vagator beach panorama Goa']
    }
  },
  'kerala': {
    primary: {
      location: 'Alleppey Backwaters Traditional Kettuvallam Houseboat',
      keywords: ['alleppey', 'alappuzha', 'backwaters', 'houseboat', 'kerala'],
      queries: ['Alleppey houseboat backwaters', 'Kerala backwaters traditional houseboat', 'Alappuzha houseboat reflections']
    },
    hero: {
      location: 'Panoramic Alleppey / Kumarakom Palm-Fringed Backwaters',
      keywords: ['backwaters', 'kerala', 'kumarakom', 'alleppey', 'vembanad'],
      queries: ['Kerala backwaters panorama', 'Alleppey backwaters landscape', 'Kumarakom backwaters sunset']
    }
  },
  'karnataka': {
    primary: {
      location: 'Hampi Vijaya Vittala Stone Chariot',
      keywords: ['hampi', 'stone chariot', 'vittala', 'karnataka'],
      queries: ['Hampi stone chariot', 'Vittala temple stone chariot Hampi', 'Stone chariot Hampi architectural']
    },
    hero: {
      location: 'Panoramic Hampi Boulders & Monument Landscape',
      keywords: ['hampi', 'landscape', 'boulders', 'sunset', 'ruins'],
      queries: ['Hampi landscape panorama', 'Hampi boulders ruins sunset', 'Matanga Hill Hampi sunrise view']
    }
  },
  'jharkhand': {
    primary: {
      location: 'Hundru Falls Cascading Water',
      keywords: ['hundru', 'falls', 'waterfall', 'subarnarekha', 'jharkhand'],
      queries: ['Hundru Falls Ranchi', 'Hundru waterfall Jharkhand', 'Dassam Falls Jharkhand']
    },
    hero: {
      location: 'Netarhat Hills Sunset & Forest Scenery',
      keywords: ['netarhat', 'sunset', 'hills', 'forest', 'jharkhand'],
      queries: ['Netarhat sunset Jharkhand', 'Netarhat hills sunrise', 'Jharkhand waterfalls landscape']
    }
  },
  'maharashtra': {
    primary: {
      location: 'Historic Sahyadri Hill Fort (Raigad / Rajgad)',
      keywords: ['raigad', 'rajgad', 'sinhagad', 'fort', 'sahyadri', 'maharashtra'],
      queries: ['Raigad fort Sahyadri', 'Rajgad fort Maharashtra', 'Sinhagad fort mountain view']
    },
    hero: {
      location: 'Panoramic Sahyadri Western Ghats Mountain Landscape',
      keywords: ['sahyadri', 'western ghats', 'maharashtra', 'mountains', 'panorama'],
      queries: ['Sahyadri mountain panorama', 'Western Ghats Maharashtra landscape', 'Raigad fort landscape panorama']
    }
  },
  'madhya-pradesh': {
    primary: {
      location: 'Great Stupa at Sanchi (Buddhist Heritage)',
      keywords: ['sanchi', 'stupa', 'madhya pradesh', 'torana'],
      queries: ['Sanchi Stupa Great Stupa', 'Sanchi Stupa gateway torana', 'Khajuraho temple architecture']
    },
    hero: {
      location: 'Panoramic Khajuraho Temples / Orchha Royal Landscape',
      keywords: ['khajuraho', 'orchha', 'temple', 'sunset', 'madhya pradesh'],
      queries: ['Khajuraho temples sunset', 'Orchha palace fort Betwa river', 'Khajuraho temple complex panorama']
    }
  },
  'odisha': {
    primary: {
      location: 'Konark Sun Temple Ornate Carved Stone Wheel',
      keywords: ['konark', 'sun temple', 'wheel', 'odisha'],
      queries: ['Konark Sun Temple wheel', 'Konark Sun Temple stone wheel detail', 'Konark temple stone carvings']
    },
    hero: {
      location: 'Panoramic Konark Sun Temple Heritage / Chilika Lake Landscape',
      keywords: ['konark', 'chilika', 'sun temple', 'odisha', 'sunset'],
      queries: ['Konark Sun Temple sunset landscape', 'Chilika lake sunset landscape', 'Konark Sun Temple complex panorama']
    }
  },
  'rajasthan': {
    primary: {
      location: 'Hawa Mahal Pink Sandstone Facade',
      keywords: ['hawa mahal', 'jaipur', 'rajasthan'],
      queries: ['Hawa Mahal Jaipur facade', 'Hawa Mahal Jaipur morning', 'Amber Fort Jaipur architecture']
    },
    hero: {
      location: 'Panoramic Mehrangarh Fort / Amber Fort at Golden Hour',
      keywords: ['mehrangarh', 'amber fort', 'jodhpur', 'jaipur', 'rajasthan', 'sunset'],
      queries: ['Mehrangarh Fort Jodhpur sunset panorama', 'Amber fort sunset view Jaipur', 'Jodhpur Mehrangarh fort wide']
    }
  },
  'punjab': {
    primary: {
      location: 'Golden Temple (Harmandir Sahib) Sarovar Reflections',
      keywords: ['golden temple', 'amritsar', 'harmandir', 'punjab'],
      queries: ['Golden Temple Amritsar reflection', 'Harmandir Sahib Amritsar sarovar', 'Golden Temple Amritsar daylight']
    },
    hero: {
      location: 'Wide Golden Temple Complex at Twilight / Blue Hour',
      keywords: ['golden temple', 'amritsar', 'harmandir', 'night', 'sunset'],
      queries: ['Golden Temple Amritsar night reflection', 'Golden Temple Amritsar blue hour', 'Harmandir Sahib night view']
    }
  },
  'telangana': {
    primary: {
      location: 'Charminar Heritage Architecture Hyderabad',
      keywords: ['charminar', 'hyderabad', 'telangana'],
      queries: ['Charminar Hyderabad daytime', 'Charminar Hyderabad facade', 'Charminar architecture']
    },
    hero: {
      location: 'Golconda Fort Panoramic Citadel & Sunset Skyline',
      keywords: ['golconda', 'fort', 'hyderabad', 'telangana', 'sunset'],
      queries: ['Golconda Fort Hyderabad sunset', 'Golconda fort panorama view', 'Golconda fort ramparts view']
    }
  },
  'uttar-pradesh': {
    primary: {
      location: 'Taj Mahal Symmetrical Marble Architecture',
      keywords: ['taj mahal', 'agra', 'uttar pradesh', 'marble'],
      queries: ['Taj Mahal Agra daytime', 'Taj Mahal morning light', 'Taj Mahal symmetrical reflection']
    },
    hero: {
      location: 'Wide Taj Mahal Reflection / Yamuna River Panorama',
      keywords: ['taj mahal', 'yamuna', 'agra', 'sunrise', 'sunset'],
      queries: ['Taj Mahal sunrise Yamuna reflection', 'Taj Mahal sunset reflection pool', 'Taj Mahal wide angle reflection']
    }
  },
  'tripura': {
    primary: {
      location: 'Neermahal Palace Water Architecture',
      keywords: ['neermahal', 'palace', 'tripura', 'rudrasagar'],
      queries: ['Neermahal palace Tripura', 'Neermahal Rudrasagar Lake palace', 'Neermahal water palace reflection']
    },
    hero: {
      location: 'Wide Neermahal & Rudrasagar Lake Sunset Landscape',
      keywords: ['neermahal', 'rudrasagar', 'tripura', 'lake', 'sunset'],
      queries: ['Neermahal palace sunset Tripura', 'Neermahal water palace lake wide', 'Rudrasagar lake Neermahal sunset']
    }
  },
  'uttarakhand': {
    primary: {
      location: 'Valley of Flowers / Auli Alpine Scenery',
      keywords: ['valley of flowers', 'auli', 'uttarakhand', 'himalaya'],
      queries: ['Valley of Flowers Uttarakhand', 'Auli snow mountains Uttarakhand', 'Kedarnath temple peaks']
    },
    hero: {
      location: 'Panoramic Himalayan Peaks & Valleys (Nanda Devi / Trishul)',
      keywords: ['himalaya', 'peaks', 'uttarakhand', 'panorama', 'snow'],
      queries: ['Himalayas Uttarakhand panorama', 'Nanda Devi peak sunset view', 'Auli Himalayan range sunset panorama']
    }
  },
  'andaman-and-nicobar-islands': {
    primary: {
      location: 'Radhanagar Beach Turquoise Lagoon & Palm Shore',
      keywords: ['radhanagar', 'beach', 'havelock', 'andaman'],
      queries: ['Radhanagar Beach Havelock Island', 'Radhanagar beach turquoise water', 'Havelock island beach Andaman']
    },
    hero: {
      location: 'Panoramic Andaman Island Coastline & Tropical Lagoon',
      keywords: ['andaman', 'beach', 'turquoise', 'lagoon', 'coast', 'panorama'],
      queries: ['Radhanagar beach panorama Havelock', 'Andaman islands turquoise lagoon', 'Neil island beach Andaman landscape']
    }
  },
  'chandigarh': {
    primary: {
      location: 'Nek Chand Rock Garden Sculptures',
      keywords: ['rock garden', 'chandigarh', 'nek chand'],
      queries: ['Rock Garden Chandigarh sculptures', 'Chandigarh Rock Garden Nek Chand', 'Rock Garden Chandigarh art']
    },
    hero: {
      location: 'Panoramic Sukhna Lake Promenade & Shivalik Sunset',
      keywords: ['sukhna', 'lake', 'chandigarh', 'sunset', 'shivalik'],
      queries: ['Sukhna Lake sunset Chandigarh', 'Sukhna lake promenade sunset', 'Sukhna lake panorama Shivalik']
    }
  },
  'delhi': {
    primary: {
      location: 'India Gate Iconic Monument Memorial',
      keywords: ['india gate', 'delhi', 'monument'],
      queries: ['India Gate Delhi daytime', 'India Gate New Delhi architecture', 'India Gate daylight facade']
    },
    hero: {
      // PREFERRED REFERENCE: File:India_Gate_Sunset.jpg
      location: 'India Gate Sunset Benchmark Photography',
      keywords: ['india gate', 'sunset', 'delhi'],
      queries: ['India Gate sunset Delhi', 'India Gate twilight', 'India Gate evening view']
    }
  },
  'dadra-and-nagar-haveli-and-daman-and-diu': {
    primary: {
      location: 'Diu Portuguese Sea Fort Ramparts & Bastions',
      keywords: ['diu', 'fort', 'ramparts', 'bastions', 'sea'],
      queries: ['Diu Fort ramparts', 'Diu Fort sea view', 'Diu Portuguese fort']
    },
    hero: {
      location: 'Panoramic Diu Coastline & Ocean Fortress',
      keywords: ['diu', 'coastline', 'fort', 'ocean', 'sunset', 'panorama'],
      queries: ['Diu Fort coastline panorama', 'Diu sea fort sunset', 'Diu beach coastline panorama']
    }
  },
  'puducherry': {
    primary: {
      location: 'French Quarter (White Town) Mustard-Yellow Colonial Villa',
      keywords: ['french quarter', 'white town', 'pondicherry', 'puducherry', 'yellow'],
      queries: ['French Quarter Pondicherry yellow villa', 'White Town Pondicherry architecture', 'French Quarter Pondicherry colonial']
    },
    hero: {
      location: 'Promenade Beach Sunrise & Coastal Boulevard',
      keywords: ['promenade', 'beach', 'pondicherry', 'puducherry', 'sunrise', 'sea'],
      queries: ['Promenade Beach Pondicherry sunrise', 'Pondicherry Promenade Beach sunset', 'Promenade beach Puducherry wide']
    }
  }
};

async function discoverAll() {
  const wiki = providerManager.getProvider('wikimedia');
  const results = {};

  console.log('============================================================');
  console.log('=== DISCOVERING CANDIDATES ACROSS ALL 38 ROLES ===');
  console.log('============================================================\n');

  for (const [slug, spec] of Object.entries(SPECIFICATIONS)) {
    console.log(`\n------------------------------------------------------------`);
    console.log(`Region: ${slug.toUpperCase()}`);
    results[slug] = { primary: [], hero: [] };

    for (const role of ['primary', 'hero']) {
      const roleSpec = spec[role];
      const targetW = role === 'hero' ? 1920 : 1280;
      console.log(`\n  Role: ${role.toUpperCase()} -> Target: ${roleSpec.location}`);

      // Special handling for Delhi Hero: check approved benchmark first!
      if (slug === 'delhi' && role === 'hero') {
        const benchmarkThumb = 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/95/India_Gate_Sunset.jpg/1920px-India_Gate_Sunset.jpg';
        const live = await testUrlLive(benchmarkThumb);
        if (live.ok) {
          console.log(`  ⭐ Integrated Approved Benchmark: File:India_Gate_Sunset.jpg (QS: 100, ${live.kb}KB jpeg)`);
          results[slug][role].push({
            providerName: 'wikimedia',
            providerImageId: 'File:India_Gate_Sunset.jpg',
            originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/9/95/India_Gate_Sunset.jpg',
            displayUrl: benchmarkThumb,
            thumbnailUrl: benchmarkThumb,
            sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:India_Gate_Sunset.jpg',
            title: 'India Gate Sunset',
            description: 'Beautiful sunset at India Gate in New Delhi with golden sky reflections and sharp monumental details',
            altText: 'India Gate Sunset New Delhi architectural travel photography',
            photographerName: 'Vinitsharma98',
            licenseName: 'CC BY-SA 4.0',
            licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
            attributionText: 'India Gate Sunset by Vinitsharma98 (CC BY-SA 4.0) via Wikimedia Commons',
            width: 5350,
            height: 3567,
            format: 'image/jpeg',
            qualityScore: 100,
            scores: { comp: 25, light: 20, geo: 20, tour: 15, res: 10, role: 10 },
            isBenchmark: true,
            liveCheck: live
          });
        }
      }

      const candidateMap = new Map();

      for (const q of roleSpec.queries) {
        try {
          const cands = await wiki.search(q, { limit: 5, targetWidth: targetW });
          await new Promise(r => setTimeout(r, 350));

          for (const c of cands) {
            const evalResult = evaluateCandidate(c, role, roleSpec);
            if (!evalResult.eligible || evalResult.score < 80) continue;

            const thumbUrl = makeWikimediaThumbUrl(c.originalUrl, targetW);
            const live = await testUrlLive(thumbUrl);
            await new Promise(r => setTimeout(r, 200));

            if (live.ok) {
              const item = {
                ...c,
                displayUrl: thumbUrl,
                thumbnailUrl: thumbUrl,
                qualityScore: evalResult.score,
                scores: evalResult.breakdown,
                matchedKeywords: evalResult.matchedKeywords,
                liveCheck: live
              };
              if (!candidateMap.has(c.originalUrl)) {
                candidateMap.set(c.originalUrl, item);
              }
            }
          }
        } catch (err) {
          console.warn(`    Search error for "${q}":`, err.message);
        }
      }

      const sorted = [...candidateMap.values()].sort((a, b) => b.qualityScore - a.qualityScore);
      for (const cand of sorted) {
        if (!results[slug][role].some(x => x.originalUrl === cand.originalUrl)) {
          results[slug][role].push(cand);
        }
      }

      console.log(`  Discovered ${results[slug][role].length} viable candidates. Top Score: ${results[slug][role][0]?.qualityScore || 0}`);
      if (results[slug][role][0]) {
        const top = results[slug][role][0];
        console.log(`    Top Candidate: "${top.title}" by ${top.photographerName} [${top.liveCheck.kb}KB, ${top.liveCheck.format}]`);
      }
    }
  }

  const outPath = path.resolve('backend/scratch/premium_38_candidates.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`\n✓ Discovery complete. Full candidate database saved to: ${outPath}`);
}

discoverAll().catch(e => {
  console.error('Fatal Discovery Error:', e);
  process.exit(1);
});
