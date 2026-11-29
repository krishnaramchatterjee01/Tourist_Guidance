import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

// Raw prompt lists
const STATE_CARD_ALLOWLIST_RAW = [
  'Gujarat', 'Haryana', 'Jharkhand', 'Karnataka', 'Madhya Pradesh',
  'Maharashtra', 'Odisha', 'Punjab', 'Telangana', 'Tamil Nadu',
  'Uttar Pradesh', 'Tripura', 'Uttarakhand', 'Chandigarh', 'Delhi',
  'Dadra and Nagar Haveli and Daman and Diu', 'Jammu and Kashmir',
  'Ladakh', 'Lakshadweep'
];

const RAW_DISTRICT_ALLOWLIST = {
  'Andhra Pradesh': [
    'Anantapuramu', 'Alluri Sitharama Raju', 'Annamayya', 'Chittoor',
    'Krishna', 'Guntur', 'Kurnool', 'Tirupati', 'Sri Potti Sriramulu Nellore',
    'Vizianagaram', 'Visakhapatnam', 'YSR Kadapa'
  ],
  'Arunachal Pradesh': [
    'East Siang', 'Pakke Kessang', 'Lower Siang', 'Longding', 'Tirap', 'West Siang'
  ],
  'Assam': [
    'Bongaigaon', 'Chirang', 'Dhubri', 'Dhemaji', 'Dibrugarh', 'Goalpara',
    'Hailakandi', 'Lakhimpur', 'Majuli', 'Morigaon'
  ],
  'Bihar': [
    'Araria', 'Arwal', 'Aurangabad', 'Banka', 'Bhojpur', 'Buxar', 'Gopalganj',
    'Jamui', 'Jehanabad', 'Kaimur', 'Khagaria', 'Madhepura', 'Lakhisarai',
    'Nalanda', 'Munger', 'Nawada', 'Patna', 'Sitamarhi', 'Siwan', 'Supaul',
    'West Champaran', 'Vaishali'
  ],
  'Chhattisgarh': [
    'Kondagaon', 'Korba', 'Manendragarh-Chirmiri-Bharatpur', 'Koriya',
    'Mohla-Manpur-Ambagarh Chowki', 'Raipur', 'Raigarh', 'Uttar Bastar Kanker'
  ],
  'Goa': [
    'South Goa'
  ],
  'Gujarat': [
    'Ahmedabad', 'Amreli', 'Anand', 'Aravalli', 'Banaskantha', 'Chhota Udepur',
    'Botad', 'Bhavnagar', 'Dang', 'Devbhumi Dwarka', 'Gir Somnath', 'Jamnagar',
    'Junagadh', 'Kheda', 'Mahisagar', 'Morbi', 'Mehsana', 'Panchmahal', 'Navsari',
    'Narmada', 'Patan', 'Porbandar', 'Rajkot', 'Sabarkantha', 'Surat',
    'Surendranagar', 'Valsad'
  ],
  'Haryana': [
    'Bhiwani', 'Charkhi Dadri', 'Faridabad', 'Fatehabad', 'Gurugram', 'Hansi',
    'Hisar', 'Jind', 'Kaithal', 'Karnal', 'Nuh', 'Palwal', 'Panchkula',
    'Panipat', 'Rewari', 'Sirsa', 'Sonipat', 'Yamunanagar'
  ],
  'Himachal Pradesh': [
    'Bilaspur', 'Solan', 'Una'
  ],
  'Jharkhand': [
    'Bokaro', 'Jamtara', 'Dhanbad', 'Garhwa', 'Giridih', 'Hazaribagh',
    'Khunti', 'Koderma', 'Latehar', 'Lohardaga', 'Palamu', 'Ramgarh',
    'Sahibganj', 'West Singhbhum'
  ],
  'Karnataka': [
    'Bagalkot', 'Ballari', 'Bengaluru Urban', 'Chikkamagaluru', 'Chitradurga',
    'Dharwad', 'Hassan', 'Gadag', 'Kalaburagi', 'Kodagu', 'Koppal', 'Raichur',
    'Tumakuru', 'Udupi', 'Vijayanagara', 'Yadgir'
  ],
  'Kerala': [
    'Kasaragod', 'Kollam', 'Pathanamthitta', 'Thiruvananthapuram', 'Thrissur'
  ],
  'Madhya Pradesh': [
    'Agar Malwa', 'Alirajpur', 'Anuppur', 'Balaghat', 'Barwani', 'Bhopal',
    'Dewas', 'Damoh', 'Dindori', 'Guna', 'Harda', 'Indore', 'Jabalpur',
    'Katni', 'Jhabua'
  ],
  'Maharashtra': [
    'Ahmednagar (Ahilyanagar)', 'Akola', 'Amravati', 'Buldhana', 'Dharashiv',
    'Gondia', 'Dhule', 'Jalgaon', 'Hingoli', 'Jalna', 'Kolhapur', 'Latur',
    'Mumbai City', 'Mumbai Suburban', 'Nagpur', 'Nanded', 'Nandurbar', 'Palghar',
    'Raigad', 'Parbhani', 'Pune', 'Ratnagiri', 'Sangli', 'Satara', 'Solapur',
    'Washim'
  ],
  'Manipur': [
    'Chandel', 'Churachandpur', 'Imphal East', 'Imphal West', 'Jiribam',
    'Kakching', 'Kangpokpi', 'Noney', 'Pherzawl', 'Tamenglong', 'Tengnoupal', 'Ukhrul'
  ],
  'Meghalaya': [
    'South Garo Hills', 'South West Garo Hills', 'West Garo Hills'
  ],
  'Mizoram': [
    'Kolasib', 'Lunglei', 'Mamit', 'Siaha', 'Serchhip'
  ],
  'Nagaland': [
    'Dimapur', 'Mokokchung', 'Mon', 'Noklak', 'Zunheboto'
  ],
  'Odisha': [
    'Angul', 'Balangir', 'Bargarh', 'Bhadrak', 'Boudh', 'Deogarh', 'Dhenkanal',
    'Ganjam', 'Jagatsinghpur', 'Jajpur', 'Jharsuguda', 'Kalahandi', 'Kandhamal',
    'Kendrapara', 'Keonjhar', 'Khordha', 'Koraput', 'Malkangiri', 'Nabarangpur',
    'Puri', 'Rayagada', 'Sambalpur', 'Subarnapur', 'Sundargarh'
  ],
  'Punjab': [
    'Faridkot', 'Fatehgarh Sahib', 'Fazilka', 'Gurdaspur', 'Hoshiarpur',
    'Jalandhar', 'Kaphurtala', 'Kapurthala', 'Ludhiana', 'Malerkotla', 'Mansa',
    'Moga', 'Pathankot', 'Patiala', 'Rupnagar', 'Sangrur',
    'Sahibzada Ajit Singh Nagar', 'Sri Muktsar Sahib', 'Tarn Taran'
  ],
  'Rajasthan': [
    'Balotra', 'Banswara', 'Baran', 'Barmer', 'Beawar', 'Bhilwara', 'Bikaner',
    'Bundi', 'Chittorgarh', 'Churu', 'Dausa', 'Dholpur', 'Dungarpur',
    'Sri Ganganagar', 'Jaipur', 'Jhalawar', 'Jodhpur', 'Karauli', 'Kota',
    'Kotputli-Behror', 'Phalodi', 'Sikar'
  ],
  'Sikkim': [
    'Gyalshing'
  ],
  'Tamil Nadu': [
    'Dharmapuri', 'Dindigul', 'Kallakurichi', 'Karur', 'Krishnagiri',
    'Madurai', 'Pudukkottai', 'Ramanathapuram', 'Ranipet', 'Salem',
    'Sivaganga', 'Tenkasi', 'Thoothukudi', 'Tiruchirappalli', 'Tirunelveli',
    'Tirupattur', 'Tiruppur', 'Tiruvallur', 'Viluppuram', 'Virudhunagar'
  ],
  'Telangana': [
    'Hyderabad', 'Bhadradri Kothagudem', 'Jagtial', 'Jayashankar Bhupalpally',
    'Jogulamba Gadwal', 'Kamareddy', 'Khammam', 'Kumuram Bheem Asifabad',
    'Mahabubabad', 'Mahabubnagar', 'Mancherial', 'Medchal-Malkajgiri',
    'Nalgonda', 'Narayanpet', 'Nirmal', 'Nizamabad', 'Peddapalli',
    'Rajanna Sircilla', 'Ranga Reddy', 'Siddipet', 'Vikarabad', 'Yadadri Bhuvanagiri'
  ],
  'Tripura': 'ALL',
  'Uttar Pradesh': [
    'Agra', 'Aligarh', 'Ambedkar Nagar', 'Amethi', 'Amroha', 'Auraiya',
    'Ayodhya', 'Azamgarh', 'Baghpat', 'Bahraich', 'Ballia', 'Balrampur',
    'Bareilly', 'Basti', 'Bhadohi', 'Bijnor', 'Budaun', 'Bulandshahr',
    'Chandauli', 'Chitrakoot', 'Deoria', 'Etah', 'Farrukhabad', 'Fatehpur',
    'Firozabad', 'Gautam Buddha Nagar', 'Ghaziabad', 'Gonda', 'Gorakhpur',
    'Hamirpur', 'Hapur', 'Hardoi', 'Hathras', 'Jalaun', 'Jaunpur', 'Jhansi',
    'Kannauj', 'Kanpur Dehat', 'Kanpur Nagar', 'Kasganj', 'Kaushambi',
    'Kushinagar', 'Lalitpur', 'Maharajganj', 'Mahoba', 'Mainpuri', 'Mathura',
    'Mau', 'Mirzapur', 'Moradabad', 'Meerut', 'Muzaffarnagar', 'Pratapgarh',
    'Pilibhit', 'Saharanpur', 'Sambhal', 'Sant Kabir Nagar', 'Shamli',
    'Shravasti', 'Siddharthnagar', 'Sitapur', 'Sonbhadra', 'Sultanpur',
    'Unnao', 'Varanasi'
  ],
  'Uttarakhand': [
    'Almora', 'Bageshwar', 'Champawat', 'Dehradun', 'Haridwar', 'Nainital',
    'Pauri Garhwal', 'Pithoragarh', 'Tehri Garhwal', 'Udham Singh Nagar', 'Uttarkashi'
  ],
  'West Bengal': [
    'Alipurduar', 'Bankura', 'Birbhum', 'Cooch Behar', 'Darjeeling', 'Hooghly',
    'Howrah', 'Jhargram', 'Kalimpong', 'Nadia', 'North 24 Parganas',
    'Paschim Bardhaman', 'Paschim Medinipur', 'Purba Bardhaman',
    'Purba Medinipur', 'Purulia', 'Uttar Dinajpur', 'South 24 Parganas'
  ],
  'Andaman and Nicobar Islands': [
    'Nicobar'
  ],
  'Chandigarh': 'ALL',
  'Dadra and Nagar Haveli and Daman and Diu': 'ALL',
  'Delhi': 'ALL',
  'Jammu and Kashmir': [
    'Kishtwar', 'Jammu', 'Kupwara', 'Kulgam'
  ],
  'Ladakh': [
    'Kargil'
  ],
  'Lakshadweep': 'NONE',
  'Puducherry': [
    'Puducherry', 'Karaikal'
  ]
};

// Explicit ambiguity tokens from prompt Section: NAME RESOLUTION AND OWNER CONFIRMATION
const AMBIGUOUS_TOKENS = [
  { state: 'Andhra Pradesh', spoken: 'Anand', reason: 'Spoken Anand in AP (Anand is in Gujarat; possibly Ananthapuramu?)' },
  { state: 'Andhra Pradesh', spoken: 'Nalanda', reason: 'Spoken Nalanda in AP (Nalanda is in Bihar)' },
  { state: 'Andhra Pradesh', spoken: 'Pulavaram', reason: 'Polavaram is a mandal/irrigation project, not an official district in DB' },
  { state: 'Andhra Pradesh', spoken: 'Sri Mallu / Nellore sequence', reason: 'Sri Potti Sriramulu Nellore interpretation' },
  { state: 'Arunachal Pradesh', spoken: 'Purnang Kame', reason: 'Possible Kurung Kumey, unconfirmed' },
  { state: 'Arunachal Pradesh', spoken: 'Longding', reason: 'Longding transcription interpretation verification' },
  { state: 'Bihar', spoken: 'Khagaria interpretation', reason: 'Khagaria spoken transcription ambiguity' },
  { state: 'Gujarat', spoken: 'Bhavtarada', reason: 'Bhavtarada spoken token (Valsad is provisional, not authorized without confirmation)' },
  { state: 'Madhya Pradesh', spoken: 'Alipur versus Alirajpur', reason: 'Spoken Alipur vs Alirajpur distinction' },
  { state: 'Tamil Nadu', spoken: 'Ramembabul', reason: 'Unrecognized spoken token' },
  { state: 'Tamil Nadu', spoken: 'Vaibhaganjaga', reason: 'Sivaganga is provisional, unconfirmed' },
  { state: 'Tamil Nadu', spoken: 'Tiruvalli', reason: 'Tirunelveli is provisional, unconfirmed' },
  { state: 'Tamil Nadu', spoken: 'Tirupapur', reason: 'Tiruppur is provisional, unconfirmed' },
  { state: 'Telangana', spoken: 'Khalibada', reason: 'Unrecognized spoken token' },
  { state: 'Telangana', spoken: 'Varandre', reason: 'Unrecognized spoken token' },
  { state: 'Telangana', spoken: 'Kothagrem', reason: 'Bhadradri Kothagudem is provisional, unconfirmed' },
  { state: 'Uttar Pradesh', spoken: 'Maha Mahaba', reason: 'Mahoba is provisional, unconfirmed' },
  { state: 'Haryana', spoken: 'Hansi', reason: 'Hansi must be checked against DB inventory' }
];

async function runPreflight() {
  const pool = getPool();
  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 3: PREFLIGHT AUDIT & INVENTORY ===');
  console.log('============================================================\n');

  // 1. Fetch DB states and districts
  const [dbStates] = await pool.query('SELECT id, name, slug, region_type, image_url, hero_image_url FROM states ORDER BY id');
  const [dbDistricts] = await pool.query('SELECT id, state_id, name, slug, image_url, hero_image_url FROM districts ORDER BY id');
  const [dbPlaces] = await pool.query('SELECT id, state_id, district_id, name, slug, image_url FROM tourist_places ORDER BY id');
  const [dbCollections] = await pool.query('SELECT * FROM destination_collections ORDER BY id');
  const [dbCollectionItems] = await pool.query('SELECT * FROM collection_items ORDER BY id');
  const [dbEntityImages] = await pool.query('SELECT * FROM entity_images ORDER BY id');

  console.log(`DB Inventory: ${dbStates.length} States, ${dbDistricts.length} Districts, ${dbPlaces.length} Places, ${dbCollectionItems.length} Collection Items.`);

  // 2. Validate State Card Allowlist
  const stateCardTargets = [];
  const stateCardNotFound = [];
  const stateMapByName = new Map();
  for (const s of dbStates) {
    stateMapByName.set(s.name.toLowerCase().trim(), s);
  }

  for (const rawName of STATE_CARD_ALLOWLIST_RAW) {
    const s = stateMapByName.get(rawName.toLowerCase().trim());
    if (s) {
      stateCardTargets.push({
        stateId: s.id,
        stateName: s.name,
        slug: s.slug,
        currentImageUrl: s.image_url,
        heroImageUrl: s.hero_image_url
      });
    } else {
      stateCardNotFound.push(rawName);
    }
  }

  console.log(`\nState Card Targets: ${stateCardTargets.length} matched, ${stateCardNotFound.length} not found.`);
  if (stateCardNotFound.length > 0) {
    console.warn('State Card targets not found:', stateCardNotFound);
  }

  // 3. Process District Allowlist
  const confirmedDistrictTargets = [];
  const confirmationQueue = []; // Ambiguous / provisional targets held
  const absentTargets = [];

  // Group DB districts by state_id
  const districtsByStateId = new Map();
  for (const d of dbDistricts) {
    if (!districtsByStateId.has(d.state_id)) districtsByStateId.set(d.state_id, []);
    districtsByStateId.get(d.state_id).push(d);
  }

  // Check Hansi in Haryana
  const haryanaState = stateMapByName.get('haryana');
  const haryanaDistricts = districtsByStateId.get(haryanaState.id) || [];
  const hasHansi = haryanaDistricts.some(d => d.name.toLowerCase().includes('hansi'));
  console.log(`Haryana Hansi check in database: ${hasHansi ? 'FOUND' : 'ABSENT (Excluding safely)'}`);

  // Build a set of ambiguous district names that should be held
  const ambiguousSet = new Set();
  // According to prompt instructions:
  // - Gujarat: Valsad is provisional, not authorized without confirmation.
  // - Tamil Nadu: Sivaganga provisional, Tirunelveli provisional, Tiruppur provisional.
  // - Uttar Pradesh: Mahoba provisional.
  // - Madhya Pradesh: Alipur / Alirajpur distinction.
  // - Telangana: Bhadradri Kothagudem provisional.
  // - Arunachal Pradesh: Kurung Kumey / Longding check.
  ambiguousSet.add('Gujarat:Valsad');
  ambiguousSet.add('Tamil Nadu:Sivaganga');
  ambiguousSet.add('Tamil Nadu:Tirunelveli');
  ambiguousSet.add('Tamil Nadu:Tiruppur');
  ambiguousSet.add('Uttar Pradesh:Mahoba');
  ambiguousSet.add('Telangana:Bhadradri Kothagudem');

  // Also include the raw unconfirmed tokens in Confirmation Queue
  for (const at of AMBIGUOUS_TOKENS) {
    confirmationQueue.push({
      state: at.state,
      rawSpoken: at.spoken,
      status: 'HELD_PENDING_CONFIRMATION',
      reason: at.reason
    });
  }

  // Known historical / alternate aliases
  const districtAliasMap = {
    'ahmednagar (ahilyanagar)': 'ahmednagar',
    'kaphurtala': 'kapurthala',
    'ranga reddy': 'rangareddy',
    'bagalkot': 'bagalkote',
    'anantapuramu': 'ananthapuramu',
    'chhota udepur': 'chhota udaipur',
    'zunheboto': 'zünheboto',
    'keonjhar': 'kendujhar',
    'sri ganganagar': 'ganganagar',
    'tirupattur': 'tirupathur'
  };

  for (const [stateName, requestedDistricts] of Object.entries(RAW_DISTRICT_ALLOWLIST)) {
    const s = stateMapByName.get(stateName.toLowerCase().trim());
    if (!s) {
      console.warn(`State not found in DB: ${stateName}`);
      continue;
    }

    const stateDists = districtsByStateId.get(s.id) || [];
    const distMapByName = new Map();
    for (const d of stateDists) {
      distMapByName.set(d.name.toLowerCase().trim(), d);
      distMapByName.set(d.slug.toLowerCase().trim(), d);
    }

    if (requestedDistricts === 'NONE') {
      console.log(`[${stateName}] Explicitly 0 districts requested.`);
      continue;
    }

    if (requestedDistricts === 'ALL') {
      console.log(`[${stateName}] ALL ${stateDists.length} districts requested.`);
      for (const d of stateDists) {
        confirmedDistrictTargets.push({
          districtId: d.id,
          districtName: d.name,
          stateId: s.id,
          stateName: s.name,
          slug: d.slug,
          currentImageUrl: d.image_url
        });
      }
      continue;
    }

    // List of names
    const seenInState = new Set();
    for (let reqName of requestedDistricts) {
      reqName = reqName.trim();
      const normName = reqName.toLowerCase();
      if (seenInState.has(normName)) continue; // deduplicate
      seenInState.add(normName);

      // Check if ambiguous
      const ambKey = `${s.name}:${reqName}`;
      if (ambiguousSet.has(ambKey)) {
        const candidate = distMapByName.get(normName) || distMapByName.get(districtAliasMap[normName]);
        confirmationQueue.push({
          state: s.name,
          rawSpoken: reqName,
          candidate: candidate ? `${candidate.name} (ID: ${candidate.id})` : 'None',
          status: 'HELD_PROVISIONAL',
          reason: 'Explicitly marked provisional in prompt Section "NAME RESOLUTION"'
        });
        continue;
      }

      // Check Hansi
      if (reqName.toLowerCase() === 'hansi') {
        absentTargets.push({ state: s.name, name: reqName, reason: 'Not in database inventory' });
        continue;
      }

      // Attempt match
      let matchedDist = distMapByName.get(normName);
      if (!matchedDist && districtAliasMap[normName]) {
        matchedDist = distMapByName.get(districtAliasMap[normName]);
      }

      if (matchedDist) {
        confirmedDistrictTargets.push({
          districtId: matchedDist.id,
          districtName: matchedDist.name,
          stateId: s.id,
          stateName: s.name,
          slug: matchedDist.slug,
          currentImageUrl: matchedDist.image_url
        });
      } else {
        absentTargets.push({ state: s.name, name: reqName, reason: 'No matching district in DB' });
      }
    }
  }

  // Deduplicate confirmed district targets by districtId
  const uniqueConfirmedDistricts = [];
  const seenDistIds = new Set();
  for (const d of confirmedDistrictTargets) {
    if (!seenDistIds.has(d.districtId)) {
      seenDistIds.add(d.districtId);
      uniqueConfirmedDistricts.push(d);
    }
  }

  console.log(`\nConfirmed District Targets: ${uniqueConfirmedDistricts.length}`);
  console.log(`Confirmation Queue (Held Ambiguous): ${confirmationQueue.length}`);
  console.log(`Absent / Excluded Targets: ${absentTargets.length}`);

  // 4. Remaining Website Images (Mandatory Replacement):
  // - tourist_places (172)
  // - collection_items (52)
  console.log(`\nRemaining Website Images Targets:`);
  console.log(`- Tourist Places (Attractions/Heritage/Monuments): ${dbPlaces.length}`);
  console.log(`- Collection Items (Explore, Top Places, Sliders): ${dbCollectionItems.length}`);

  // 5. Protected Administrative Entities (Must NOT be modified):
  const targetDistIdSet = new Set(uniqueConfirmedDistricts.map(d => d.districtId));
  const protectedDistricts = dbDistricts.filter(d => !targetDistIdSet.has(d.id));
  console.log(`\nProtected Administrative Districts: ${protectedDistricts.length} / 784`);

  const targetStateCardSet = new Set(stateCardTargets.map(s => s.stateId));
  const protectedStateCards = dbStates.filter(s => !targetStateCardSet.has(s.id));
  console.log(`Protected State Cards: ${protectedStateCards.length} / 36`);

  // 6. Generate Full Stage 3 Pre-Migration Scoped Backup
  const backupData = {
    metadata: {
      timestamp: new Date().toISOString(),
      task: 'CIMS Phase 4 Stage 3 Pre-Migration Scoped Backup',
      counts: {
        states: dbStates.length,
        districts: dbDistricts.length,
        places: dbPlaces.length,
        collections: dbCollections.length,
        collectionItems: dbCollectionItems.length,
        entityImages: dbEntityImages.length
      }
    },
    states: dbStates,
    districts: dbDistricts,
    tourist_places: dbPlaces,
    destination_collections: dbCollections,
    collection_items: dbCollectionItems,
    entity_images: dbEntityImages
  };

  const backupDir = path.resolve('backend/database/backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, 'cims_phase4_stage3_pre_migration_backup_20261129.json');
  fs.writeFileSync(backupFile, JSON.stringify(backupData, null, 2), 'utf8');
  console.log(`\n✓ Pre-migration safety backup saved: ${backupFile} (${fs.statSync(backupFile).size} bytes)`);

  // 7. Save immutable target and protected manifests
  const scratchDir = path.resolve('backend/scratch');
  if (!fs.existsSync(scratchDir)) fs.mkdirSync(scratchDir, { recursive: true });

  const targetManifest = {
    timestamp: new Date().toISOString(),
    stateCardTargets,
    confirmedDistrictTargets: uniqueConfirmedDistricts,
    touristPlaceTargets: dbPlaces.map(p => ({ id: p.id, name: p.name, stateId: p.state_id, districtId: p.district_id, currentImageUrl: p.image_url })),
    collectionItemTargets: dbCollectionItems.map(c => ({ id: c.id, collectionId: c.collection_id, destinationName: c.destination_name, currentImageUrl: c.image_url })),
    confirmationQueue,
    absentTargets
  };

  const protectedManifest = {
    timestamp: new Date().toISOString(),
    protectedStateCardIds: protectedStateCards.map(s => s.id),
    protectedDistrictIds: protectedDistricts.map(d => d.id)
  };

  fs.writeFileSync(path.join(scratchDir, 'stage3_target_manifest.json'), JSON.stringify(targetManifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(scratchDir, 'stage3_protected_manifest.json'), JSON.stringify(protectedManifest, null, 2), 'utf8');

  console.log(`✓ Target manifest saved to backend/scratch/stage3_target_manifest.json`);
  console.log(`✓ Protected manifest saved to backend/scratch/stage3_protected_manifest.json`);

  await closePool();
}

runPreflight().catch(async (e) => {
  console.error('Preflight Error:', e);
  await closePool();
  process.exit(1);
});
