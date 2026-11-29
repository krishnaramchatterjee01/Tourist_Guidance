import fs from 'fs';
import path from 'path';

const candidatesPath = path.resolve('backend/scratch/premium_38_candidates.json');
const allData = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));

// Curate the strongest candidate for each of the 38 roles
const selected = [];

// Curated selections based on user visual directions and authentic professional travel photography
const CURATION_PREFERENCES = {
  'andhra-pradesh': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('araku') && c.title.toLowerCase().includes('coffee'),
      location: 'Araku Valley Coffee Plantations, Ananthagiri Hills',
      subject: 'Araku Valley rolling emerald hills and coffee plantations in Ananthagiri Hills'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('gandikota') && c.title.toLowerCase().includes('sunset'),
      location: 'Gandikota Grand Canyon & Pennar River Gorge',
      subject: 'Sunset panoramic view of Gandikota canyon and Pennar River gorge'
    }
  },
  'goa': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('palolem') && c.title.toLowerCase().includes('sunset'),
      location: 'Palolem Beach, South Goa',
      subject: 'Palolem Beach crescent shoreline with leaning coconut palms at golden hour'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('sunset') && !c.title.toLowerCase().includes('palolem'),
      location: 'Goan Coastal Beach & Sunset Horizon',
      subject: 'Wide panoramic sunset over the Goan coastline with rolling Arabian Sea waves'
    }
  },
  'kerala': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('houseboat') && c.title.toLowerCase().includes('backwaters'),
      location: 'Alleppey (Alappuzha) Backwaters',
      subject: 'Traditional Kettuvallam houseboat gliding on palm-fringed Alleppey backwaters'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('vembanad') || (c.title.toLowerCase().includes('backwaters') && !c.title.toLowerCase().includes('houseboat')),
      location: 'Vembanad Lake & Kumarakom Backwaters',
      subject: 'Panoramic Vembanad sunset over calm backwater channels and coconut groves'
    }
  },
  'karnataka': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('stone chariot'),
      location: 'Vijaya Vittala Temple Complex, Hampi',
      subject: 'Iconic monolithic Stone Chariot with intricate Dravidian stone carvings in Hampi'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('sunset') || c.title.toLowerCase().includes('boulders'),
      location: 'Hampi Boulder Landscape & Tungabhadra Valley',
      subject: 'Sunset panoramic view of Hampi boulder-strewn terrain and Vijayanagara ruins'
    }
  },
  'jharkhand': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('hundru'),
      location: 'Hundru Falls, Ranchi',
      subject: 'Hundru Falls cascading over granite cliffs on the Subarnarekha River'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('netarhat') || c.title.toLowerCase().includes('magnolia'),
      location: 'Netarhat Hills & Magnolia Point',
      subject: 'Magnolia Sunset Point at Netarhat overlooking dense Sal forests and rolling plateau'
    }
  },
  'maharashtra': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('sinhagad') || c.title.toLowerCase().includes('raigad'),
      location: 'Sinhagad / Raigad Sahyadri Hill Fort',
      subject: 'Historic stone ramparts and bastions of Sahyadri hill fort overlooking rugged Western Ghats'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('sahyadri') || c.title.toLowerCase().includes('western ghats'),
      location: 'Sahyadri Range & Western Ghats Panorama',
      subject: 'Expansive panoramic mountain vistas of the Sahyadri Western Ghats escarpments'
    }
  },
  'madhya-pradesh': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('stupa') && c.title.toLowerCase().includes('sanchi'),
      location: 'Great Stupa at Sanchi (UNESCO World Heritage)',
      subject: 'Hemispherical dome and ornately carved Torana gateways of the Great Stupa at Sanchi'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('kandariya') || c.title.toLowerCase().includes('khajuraho'),
      location: 'Khajuraho Temple Complex at Sunset',
      subject: 'Panoramic sunset silhouette of Kandariya Mahadeva and Devi Jagadambi temples at Khajuraho'
    }
  },
  'odisha': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('stone wheel') || c.title.toLowerCase().includes('wheel'),
      location: 'Konark Sun Temple Carved Chariot Wheel',
      subject: 'Exquisitely carved 13th-century stone sundial wheel at the Konark Sun Temple'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('chilika') || (c.title.toLowerCase().includes('sun temple') && !c.title.toLowerCase().includes('stone wheel')),
      location: 'Sun Temple Complex Konark / Chilika Lake',
      subject: 'Majestic monumental architecture of the 13th-century Konark Sun Temple complex'
    }
  },
  'rajasthan': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('hawa mahal'),
      location: 'Hawa Mahal (Palace of Winds), Jaipur',
      subject: 'Intricate pink sandstone jharokhas and latticework of Hawa Mahal facade in Jaipur'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('amer fort') || c.title.toLowerCase().includes('dusk'),
      location: 'Amer Fort & Maota Lake Panorama, Jaipur',
      subject: 'Panoramic dusk landscape of Amer Fort illuminated along rugged Aravalli hill ridges'
    }
  },
  'punjab': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('golden temple') && !c.title.toLowerCase().includes('night'),
      location: 'Harmandir Sahib (Golden Temple), Amritsar',
      subject: 'Gilded sanctum of Harmandir Sahib reflecting in the sacred Amrit Sarovar waters'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('night') || c.title.toLowerCase().includes('blue hour'),
      location: 'Golden Temple Complex Illuminated at Night',
      subject: 'Panoramic twilight view of the Golden Temple complex illuminated against deep blue skies'
    }
  },
  'telangana': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('charminar'),
      location: 'Charminar Monument, Old Hyderabad',
      subject: 'Four grand minarets and ornate stucco arches of the iconic Charminar in Hyderabad'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('golconda') && c.title.toLowerCase().includes('sunset'),
      location: 'Golconda Fort Citadel & Sunset Skyline',
      subject: 'Sunset panoramic view across the fortified ramparts of Golconda Fort towards Hyderabad skyline'
    }
  },
  'uttar-pradesh': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('taj mahal') && c.title.toLowerCase().includes('morning'),
      location: 'Taj Mahal White Marble Monument, Agra',
      subject: 'Symmetrical ivory-white marble architecture of the Taj Mahal in crisp morning light'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('taj') && !c.title.toLowerCase().includes('morning'),
      location: 'Taj Mahal Sunrise & Reflecting Pool Panorama',
      subject: 'Wide cinematic sunrise composition of the Taj Mahal reflecting in Yamuna lotus pool'
    }
  },
  'tripura': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('neer mahal') || c.title.toLowerCase().includes('neermahal'),
      location: 'Neermahal Water Palace, Melaghar',
      subject: 'White and red royal pavilions of Neermahal palace surrounded by Rudrasagar Lake waters'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('sunset') || c.title.toLowerCase().includes('wide'),
      location: 'Neermahal & Rudrasagar Lake Sunset Vista',
      subject: 'Atmospheric sunset view across the shimmering waters of Rudrasagar Lake towards Neermahal'
    }
  },
  'uttarakhand': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('kedarnath') || c.title.toLowerCase().includes('valley of flowers'),
      location: 'Kedarnath Temple & Snow-Capped Himalayan Peaks',
      subject: 'Ancient stone sanctum of Kedarnath Temple framed by towering Himalayan snow peaks at dawn'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('kalindi') || c.title.toLowerCase().includes('himalayas') || c.title.toLowerCase().includes('panorama'),
      location: 'High Himalayan Peaks Panorama, Garhwal',
      subject: 'Grand panoramic expanse of snow-covered Himalayan peaks in Uttarkashi Garhwal region'
    }
  },
  'andaman-and-nicobar-islands': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('radhanagar') && c.title.toLowerCase().includes('sunset'),
      location: 'Radhanagar Beach (Beach No. 7), Havelock Island',
      subject: 'Pristine white sand curve and gentle turquoise waves at Radhanagar Beach before sunset'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('havelock') && !c.title.toLowerCase().includes('radhanagar beach before sunset'),
      location: 'Havelock Island Coastline & Tropical Lagoon',
      subject: 'Panoramic tropical island coastline with coastal Mahua trees and crystal turquoise lagoon'
    }
  },
  'chandigarh': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('rock garden'),
      location: 'Nek Chand Rock Garden, Chandigarh',
      subject: 'Whimsical recycled ceramic sculptures and mosaic courtyards at Nek Chand Rock Garden'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('sukhna lake') && c.title.toLowerCase().includes('sunset'),
      location: 'Sukhna Lake Promenade & Shivalik Sunset',
      subject: 'Serene sunset panoramic view across Sukhna Lake reflecting the distant Shivalik foothill range'
    }
  },
  'delhi': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('india gate') && !c.title.toLowerCase().includes('sunset'),
      location: 'India Gate Memorial, Central Vista, New Delhi',
      subject: 'Majestic 42-meter triumphal arch of India Gate in clear daylight along Kartavya Path'
    },
    hero: {
      prefer: (c) => c.isBenchmark === true || c.title.toLowerCase().includes('sunset'),
      location: 'India Gate Sunset Benchmark Photography',
      subject: 'Approved Reference: India Gate at sunset with warm amber skies and sharp monumental silhouette'
    }
  },
  'dadra-and-nagar-haveli-and-daman-and-diu': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('diu fort') && c.title.toLowerCase().includes('sea'),
      location: 'Diu Portuguese Sea Fort Ramparts',
      subject: 'Historic Portuguese sea fort bastions and cannons overlooking the crashing Arabian Sea'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('nagoa beach') || c.title.toLowerCase().includes('diu fortress'),
      location: 'Nagoa Beach Crescent & Diu Coastline',
      subject: 'Panoramic horseshoe-shaped Nagoa Beach with unique Hoka palm trees and clear blue coastal waters'
    }
  },
  'puducherry': {
    primary: {
      prefer: (c) => c.title.toLowerCase().includes('french quarter') || c.title.toLowerCase().includes('wus02279'),
      location: 'French Quarter (White Town), Puducherry',
      subject: 'Classic French colonial streetscape with vibrant mustard-yellow facade and bougainvillea'
    },
    hero: {
      prefer: (c) => c.title.toLowerCase().includes('pondicherry seafront') || c.title.toLowerCase().includes('promenade'),
      location: 'Promenade Beach Seafront at Evening',
      subject: 'Atmospheric evening view along the Goubert Avenue Promenade Beach seafront in Puducherry'
    }
  }
};

for (const [slug, spec] of Object.entries(CURATION_PREFERENCES)) {
  const regCandidates = allData[slug] || { primary: [], hero: [] };

  // Select Primary
  let primCand = regCandidates.primary.find(spec.primary.prefer) || regCandidates.primary[0];
  // Select Hero (ensure distinct originalUrl)
  let heroCand = regCandidates.hero.find(c => spec.hero.prefer(c) && c.originalUrl !== primCand?.originalUrl) ||
                 regCandidates.hero.find(c => c.originalUrl !== primCand?.originalUrl) ||
                 regCandidates.hero[0];

  // Double check distinctness
  if (primCand && heroCand && primCand.originalUrl === heroCand.originalUrl) {
    const altHero = regCandidates.hero.find(c => c.originalUrl !== primCand.originalUrl);
    if (altHero) heroCand = altHero;
  }

  selected.push({
    slug,
    role: 'primary',
    targetLocation: spec.primary.location,
    targetSubject: spec.primary.subject,
    candidate: primCand
  });

  selected.push({
    slug,
    role: 'hero',
    targetLocation: spec.hero.location,
    targetSubject: spec.hero.subject,
    candidate: heroCand
  });
}

console.log(`Curated ${selected.length} / 38 target image roles.\n`);

let distinctCheck = true;
for (let i = 0; i < selected.length; i += 2) {
  const p = selected[i];
  const h = selected[i + 1];
  const pUrl = p.candidate?.originalUrl;
  const hUrl = h.candidate?.originalUrl;
  const isDistinct = pUrl !== hUrl;
  if (!isDistinct) distinctCheck = false;

  console.log(`[${p.slug.toUpperCase().padEnd(38)}]`);
  console.log(`  Card: "${p.candidate?.title}" by ${p.candidate?.photographerName} [${p.candidate?.liveCheck?.kb}KB, QS: ${p.candidate?.qualityScore}]`);
  console.log(`  Hero: "${h.candidate?.title}" by ${h.candidate?.photographerName} [${h.candidate?.liveCheck?.kb}KB, QS: ${h.candidate?.qualityScore}]`);
  console.log(`  Distinct: ${isDistinct ? 'YES ✓' : 'DUPLICATE ❌'}\n`);
}

console.log(`Distinctness Guarantee across all 19 regions: ${distinctCheck ? 'PASS ✓' : 'FAIL ❌'}`);

const outPath = path.resolve('backend/scratch/curated_38_selection.json');
fs.writeFileSync(outPath, JSON.stringify(selected, null, 2), 'utf8');
console.log(`\n✓ Curated selections saved to: ${outPath}`);
