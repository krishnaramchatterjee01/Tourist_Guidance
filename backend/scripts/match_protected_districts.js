import { getPool, closePool } from '../src/config/db.js';

const RAW_PROTECTED = {
  "Andhra Pradesh": ["Srikakulam", "Bapatla", "Dr. B.R. Ambedkar Konaseema", "Parvathipuram Manyam"],
  "Arunachal Pradesh": ["Changlang", "Dibang Valley", "East Kameng", "Kamle", "Keyi Panyor", "Kra Daadi", "Siang", "West Kameng"],
  "Assam": ["Bajali", "Darrang", "Dima Hasao", "Kamrup"],
  "Bihar": ["Begusarai", "Gaya", "Madhubani"],
  "Chhattisgarh": ["Balrampur-Ramanujganj", "Dhamtari", "Kabirdham", "Mahasamund", "Rajnandgaon", "Sarangarh-Bilaigarh", "Sukma", "Surguja"],
  "Goa": [],
  "Gujarat": ["Dahod", "Gandhinagar", "Kutch", "Vadodara"],
  "Haryana": ["Ambala", "Jhajjar", "Mahendragarh", "Rohtak"],
  "Himachal Pradesh": ["Kinnaur", "Kangra", "Lahaul and Spiti", "Mandi"],
  "Jharkhand": ["Dumka", "Ranchi"],
  "Karnataka": ["Bidar", "Bengaluru Rural", "Chikkaballapura", "Chamarajanagar", "Kolar", "Mandya", "Mysuru", "Ramanagara", "Udupi"],
  "Kerala": ["Alappuzha", "Ernakulam", "Kottayam", "Palakkad"],
  "Madhya Pradesh": ["Ashoknagar", "Bhind", "Shivpuri", "Sidhi", "Tikamgarh", "Umaria", "Vidisha", "Niwari", "Morena", "Guna", "Khargone", "Jabalpur", "Dhar"],
  "Maharashtra": ["Mumbai City", "Raigad", "Pune"],
  "Manipur": ["Imphal East", "Senapati", "Noney"],
  "Meghalaya": ["East Garo Hills", "East Jaintia Hills", "North Garo Hills", "Eastern West Khasi Hills", "Ri Bhoi", "South West Khasi Hills", "West Jaintia Hills"],
  "Mizoram": ["Aizawl", "Champhai", "Hnahthial", "Khawzawl", "Lawngtlai", "Saitual"],
  "Nagaland": ["Chümoukedima", "Kiphire", "Meluri", "Kohima", "Longleng", "Mon", "Niuland", "Peren", "Phek", "Shamator", "Tseminyu", "Wokha"],
  "Odisha": ["Balasore", "Nayagarh", "Nuapada"],
  "Punjab": ["Amritsar", "Barnala", "Tarn Taran"],
  "Rajasthan": ["Ajmer", "Churu", "Dausa", "Bhilwara", "Jhunjhunu", "Pratapgarh", "Salumbar", "Sirohi"],
  "Sikkim": ["Mangan", "Soreng", "Pakyong"],
  "Tamil Nadu": ["Ariyalur", "Chengalpattu", "Chennai", "Coimbatore", "Kanchipuram", "Kallakurichi", "Mayiladuthurai", "Vellore"],
  "Telangana": ["Jangaon", "Karimnagar", "Nalgonda", "Warangal"],
  "Tripura": [],
  "Uttar Pradesh": ["Banda", "Etawah", "Firozabad", "Lakhimpur Kheri", "Lucknow", "Mahoba"],
  "Uttarakhand": ["Rudraprayag"],
  "West Bengal": ["Kolkata", "Jhargram"],
  "Andaman and Nicobar Islands": ["North and Middle Andaman", "South Andaman"],
  "Chandigarh": [],
  "Dadra and Nagar Haveli and Daman and Diu": [],
  "Delhi": [],
  "Jammu and Kashmir": ["Anantnag", "Bandipora"],
  "Ladakh": [],
  "Lakshadweep": [],
  "Puducherry": ["Karaikal"]
};

const ALIASES = {
  "Gujarat": {
    "Kutch": "Kachchh"
  }
};

function normalize(str) {
  return str.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function matchProtected() {
  const pool = getPool();

  // Count total named in list
  let totalNamedInList = 0;
  for (const names of Object.values(RAW_PROTECTED)) {
    totalNamedInList += names.length;
  }
  console.log(`Total named in raw protected list: ${totalNamedInList}`);

  const [states] = await pool.query('SELECT id, name, slug FROM states');
  const [allDistricts] = await pool.query('SELECT id, state_id, name, slug, image_url FROM districts');

  console.log(`Loaded ${states.length} states and ${allDistricts.length} districts from DB.`);

  const matchedProtectedDistricts = [];
  const unmatchedNamed = [];

  for (const [stateName, districtNames] of Object.entries(RAW_PROTECTED)) {
    const state = states.find(s => normalize(s.name) === normalize(stateName));
    if (!state) {
      console.error(`State NOT FOUND in DB: ${stateName}`);
      continue;
    }

    const stateDistricts = allDistricts.filter(d => d.state_id === state.id);

    for (const dName of districtNames) {
      const effectiveName = ALIASES[stateName]?.[dName] || dName;
      // Try exact name match
      let match = stateDistricts.find(d => d.name.toLowerCase() === effectiveName.toLowerCase());
      // Try normalized match
      if (!match) {
        match = stateDistricts.find(d => normalize(d.name) === normalize(effectiveName));
      }
      // Try substring match
      if (!match) {
        match = stateDistricts.find(d => normalize(d.name).includes(normalize(dName)) || normalize(dName).includes(normalize(d.name)));
      }

      if (match) {
        matchedProtectedDistricts.push({
          stateId: state.id,
          stateName: state.name,
          rawName: dName,
          districtId: match.id,
          districtName: match.name,
          slug: match.slug,
          currentImageUrl: match.image_url
        });
      } else {
        unmatchedNamed.push({ stateName, dName });
      }
    }
  }

  console.log(`\nSuccessfully Matched Protected Districts: ${matchedProtectedDistricts.length} / ${totalNamedInList}`);
  if (unmatchedNamed.length > 0) {
    console.warn('Unmatched Named Districts:', unmatchedNamed);
  }

  // Check the two unconfirmed spoken names:
  console.log('\n--- Checking Unconfirmed Spoken District Names ---');
  // 1. Tamil Nadu: Chandrapur
  const tn = states.find(s => s.name.toLowerCase().includes('tamil'));
  const tnDistricts = allDistricts.filter(d => d.state_id === tn?.id);
  const tnPlau = tnDistricts.filter(d => normalize(d.name).includes('chandra') || normalize(d.name).includes('pur'));
  console.log('Tamil Nadu matches for "Chandrapur":', tnPlau.map(d => d.name));
  // Check if Chandrapur exists in another state (e.g. Maharashtra)
  const allChandrapur = allDistricts.filter(d => normalize(d.name).includes('chandrapur'));
  console.log('Districts across India matching "Chandrapur":', allChandrapur.map(d => `${d.name} (state_id: ${d.state_id})`));

  // 2. Uttarakhand: Prayagraj
  const uk = states.find(s => s.name.toLowerCase() === 'uttarakhand');
  const ukDistricts = allDistricts.filter(d => d.state_id === uk?.id);
  const ukPlau = ukDistricts.filter(d => normalize(d.name).includes('prayag') || normalize(d.name).includes('raj'));
  console.log('Uttarakhand matches for "Prayagraj":', ukPlau.map(d => d.name));
  // Prayagraj is in Uttar Pradesh (formerly Allahabad)
  const allPrayagraj = allDistricts.filter(d => normalize(d.name).includes('prayagraj') || normalize(d.name).includes('allahabad'));
  console.log('Districts across India matching "Prayagraj":', allPrayagraj.map(d => `${d.name} (state_id: ${d.state_id})`));

  // Target replacement count
  const protectedIds = new Set(matchedProtectedDistricts.map(d => d.districtId));
  const eligibleForReplacement = allDistricts.filter(d => !protectedIds.has(d.id));

  console.log('\n============================================================');
  console.log(`TOTAL DISTRICTS IN DB:           ${allDistricts.length}`);
  console.log(`CONFIRMED PROTECTED DISTRICTS:   ${matchedProtectedDistricts.length}`);
  console.log(`ELIGIBLE FOR NEW PREMIUM IMAGES: ${eligibleForReplacement.length}`);
  console.log('============================================================\n');

  const fs = await import('fs');
  fs.writeFileSync('backend/scratch/protected_districts_manifest.json', JSON.stringify(matchedProtectedDistricts, null, 2), 'utf8');
  console.log('Saved protected manifest to backend/scratch/protected_districts_manifest.json');

  await closePool();
}

matchProtected().catch(console.error);
