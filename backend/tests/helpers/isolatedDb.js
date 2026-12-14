import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import { env } from '../../src/config/env.js';
import readCache from '../../src/cache/readCache.js';
import { resetSchemaCapabilityCache } from '../../src/config/schemaCapabilities.js';
import { requireIsolatedTestPassword } from './isolatedTestEnv.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ISOLATED_DB_NAME = 'explore_india_cims_test';
export const ISOLATED_DB_USER = 'cims_test_user';
export const ISOLATED_DB_HOST = '127.0.0.1';

export function resolveIsolatedCimsPassword() {
  return requireIsolatedTestPassword('CIMS_TEST_DB_PASSWORD', {
    expectedDb: ISOLATED_DB_NAME,
    expectedUser: ISOLATED_DB_USER,
    errorPrefix: 'CIMS_ISOLATED_TEST_CONFIG_ERROR'
  });
}

export const STRICT_TEST_SQL_MODE =
  'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,STRICT_ALL_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';

const MIGRATION_FILES = [
  '001_initial_schema.sql',
  '002_centralized_image_system.sql',
  '003_ai_enhanced_cims.sql',
  '004_cims_phase5_ai_generation.sql'
];

function stripLiveDatabaseSwitch(sqlText) {
  return sqlText.replace(/^\s*USE\s+explore_india\s*;\s*$/gim, '');
}

/**
 * Provisions the isolated CIMS test database and restricted MySQL user.
 * Never executes any DDL or DML against the live `explore_india` database.
 */
export async function provisionIsolatedDatabase({
  host = env.DB_HOST,
  port = env.DB_PORT,
  adminUser = env.DB_USER,
  adminPassword = env.DB_PASSWORD
} = {}) {
  if (ISOLATED_DB_NAME === 'explore_india') {
    throw new Error('Refusing to provision isolated test database with live DB name');
  }

  const isolatedPassword = resolveIsolatedCimsPassword();

  const adminConn = await mysql.createConnection({
    host,
    port,
    user: adminUser,
    password: adminPassword,
    multipleStatements: true
  });

  try {
    await adminConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${ISOLATED_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    await adminConn.query(
      `CREATE USER IF NOT EXISTS '${ISOLATED_DB_USER}'@'${ISOLATED_DB_HOST}' IDENTIFIED BY ?`,
      [isolatedPassword]
    );
    await adminConn.query(
      `ALTER USER '${ISOLATED_DB_USER}'@'${ISOLATED_DB_HOST}' IDENTIFIED BY ?`,
      [isolatedPassword]
    );
    await adminConn.query(
      `REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${ISOLATED_DB_USER}'@'${ISOLATED_DB_HOST}'`
    );
    await adminConn.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES ON \`${ISOLATED_DB_NAME}\`.* TO '${ISOLATED_DB_USER}'@'${ISOLATED_DB_HOST}'`
    );
    await adminConn.query('FLUSH PRIVILEGES');
  } finally {
    await adminConn.end();
  }

  const isolatedConn = await mysql.createConnection({
    host,
    port,
    user: ISOLATED_DB_USER,
    password: isolatedPassword,
    database: ISOLATED_DB_NAME,
    multipleStatements: true
  });

  try {
    await isolatedConn.query(`SET SESSION sql_mode = '${STRICT_TEST_SQL_MODE}'`);

    const migrationsDir = path.resolve(__dirname, '../../database/migrations');
    for (const fileName of MIGRATION_FILES) {
      const rawSql = await fs.readFile(path.join(migrationsDir, fileName), 'utf8');
      const safeSql = stripLiveDatabaseSwitch(rawSql);

      if (fileName === '001_initial_schema.sql') {
        await isolatedConn.query(safeSql);
        await isolatedConn.query(
          'INSERT IGNORE INTO schema_migrations (version) VALUES (?)',
          [fileName]
        );
        continue;
      }

      const [existing] = await isolatedConn.query(
        'SELECT version FROM schema_migrations WHERE version = ? LIMIT 1',
        [fileName]
      );
      if (existing.length > 0) {
        continue;
      }

      await isolatedConn.query(safeSql);
      await isolatedConn.query(
        'INSERT INTO schema_migrations (version) VALUES (?)',
        [fileName]
      );
    }
  } finally {
    await isolatedConn.end();
  }
}

export async function createIsolatedTestPool() {
  const isolatedPassword = resolveIsolatedCimsPassword();
  const pool = mysql.createPool({
    host: env.DB_HOST || ISOLATED_DB_HOST,
    port: env.DB_PORT || 3306,
    user: ISOLATED_DB_USER,
    password: isolatedPassword,
    database: ISOLATED_DB_NAME,
    waitForConnections: true,
    connectionLimit: 5,
    multipleStatements: false
  });

  const conn = await pool.getConnection();
  try {
    const [dbRows] = await conn.query('SELECT DATABASE() AS db, CURRENT_USER() AS usr');
    if (dbRows[0]?.db !== ISOLATED_DB_NAME) {
      throw new Error(`Expected isolated database ${ISOLATED_DB_NAME}, got ${dbRows[0]?.db}`);
    }
    await conn.query(`SET SESSION sql_mode = '${STRICT_TEST_SQL_MODE}'`);
  } finally {
    conn.release();
  }

  return pool;
}

export async function resetAndSeedSyntheticFixtures(pool) {
  readCache.clear();
  resetSchemaCapabilityCache();
  const conn = await pool.getConnection();
  try {
    await conn.query(`SET SESSION sql_mode = '${STRICT_TEST_SQL_MODE}'`);
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const tablesToClear = [
      'image_quality_assessments',
      'image_jobs',
      'image_provider_usage',
      'image_replacement_history',
      'image_verification_logs',
      'entity_images',
      'images',
      'collection_items',
      'destination_collections',
      'tourist_places',
      'districts',
      'states'
    ];
    for (const table of tablesToClear) {
      await conn.query(`TRUNCATE TABLE \`${table}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    // Synthetic states
    const [stRaj] = await conn.query(
      `INSERT INTO states (name, slug, region_type, capital, description, tagline)
       VALUES (?, ?, 'state', ?, ?, ?)`,
      ['Rajasthan', 'rajasthan', 'Jaipur', 'Synthetic state fixture for CIMS tests', 'Land of Forts']
    );
    const [stKer] = await conn.query(
      `INSERT INTO states (name, slug, region_type, capital, description, tagline)
       VALUES (?, ?, 'state', ?, ?, ?)`,
      ['Kerala', 'kerala', 'Thiruvananthapuram', 'Synthetic coastal state fixture', 'Backwaters and Hills']
    );
    const [stWb] = await conn.query(
      `INSERT INTO states (name, slug, region_type, capital, description, tagline)
       VALUES (?, ?, 'state', ?, ?, ?)`,
      ['West Bengal', 'west-bengal', 'Kolkata', 'Synthetic eastern state fixture for WB Pilot UI test', 'Sweetest Part of India']
    );

    // Synthetic districts
    const [distJaipur] = await conn.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, short_description)
       VALUES (?, ?, ?, ?, ?)`,
      [stRaj.insertId, 'Jaipur', 'jaipur', 'Jaipur', 'Synthetic Pink City district']
    );
    const [distUdaipur] = await conn.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, short_description)
       VALUES (?, ?, ?, ?, ?)`,
      [stRaj.insertId, 'Udaipur', 'udaipur', 'Udaipur', 'Synthetic City of Lakes district']
    );
    const [distIdukki] = await conn.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, short_description)
       VALUES (?, ?, ?, ?, ?)`,
      [stKer.insertId, 'Idukki', 'idukki', 'Painavu', 'Synthetic Western Ghats district']
    );
    const [distDarjeeling] = await conn.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, short_description)
       VALUES (?, ?, ?, ?, ?)`,
      [stWb.insertId, 'Darjeeling', 'darjeeling', 'Darjeeling', 'Synthetic Queen of Hills district']
    );
    const [distHowrah] = await conn.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, short_description)
       VALUES (?, ?, ?, ?, ?)`,
      [stWb.insertId, 'Howrah', 'howrah', 'Howrah', 'Synthetic river bridge district']
    );

    // Synthetic tourist places
    const [placeHawa] = await conn.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, description, location)
       VALUES (?, ?, ?, ?, 'heritage', ?, ?)`,
      [stRaj.insertId, distJaipur.insertId, 'Hawa Mahal', 'hawa-mahal', 'Synthetic palace monument', 'Badi Choupad, Jaipur']
    );
    const [placeAmber] = await conn.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, description, location)
       VALUES (?, ?, ?, ?, 'heritage', ?, ?)`,
      [stRaj.insertId, distJaipur.insertId, 'Amber Fort', 'amber-fort', 'Synthetic hill fort monument', 'Amer, Jaipur']
    );




// Synchronize district counts for all synthetic states
await conn.query(`
 UPDATE states s
 SET total_districts = (
   SELECT COUNT(*)
   FROM districts d
   WHERE d.state_id = s.id
 )
`);
    // Synthetic images
    const insertImg = async ({
      provider = 'wikimedia',
      providerImageId,
      url,
      title,
      state,
      district = null,
      geoConfidence = 'verified_monument',
      status = 'verified',
      reviewStatus = 'auto_approved',
      isLocked = false,
      qualityScore = 90
    }) => {
      const [res] = await conn.query(
        `INSERT INTO images (
           provider_name, provider_image_id, original_url, display_url, thumbnail_url,
           title, description, alt_text, width, height, format, country, state, district,
           geographic_confidence, geographic_evidence, quality_score, status, review_status, is_locked
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1600, 1000, 'image/jpeg', 'India', ?, ?, ?, 'Synthetic test fixture', ?, ?, ?, ?)`,
        [
          provider,
          providerImageId,
          url,
          url,
          url,
          title,
          `${title} synthetic fixture`,
          title,
          state,
          district,
          geoConfidence,
          qualityScore,
          status,
          reviewStatus,
          isLocked ? 1 : 0
        ]
      );
      return res.insertId;
    };

    const brokenHawaImgId = await insertImg({
      providerImageId: 'syn-hawa-broken',
      url: 'https://upload.wikimedia.org/synthetic/hawa-broken.jpg',
      title: 'Hawa Mahal Jaipur broken primary',
      state: 'Rajasthan',
      district: 'Jaipur',
      geoConfidence: 'verified_monument',
      status: 'broken'
    });

    const approvedHawaBackupId = await insertImg({
      providerImageId: 'syn-hawa-backup-approved',
      url: 'https://upload.wikimedia.org/synthetic/hawa-approved-backup.jpg',
      title: 'Hawa Mahal Jaipur verified backup',
      state: 'Rajasthan',
      district: 'Jaipur',
      geoConfidence: 'verified_monument',
      status: 'verified',
      reviewStatus: 'auto_approved',
      isLocked: false
    });

    const brokenAmberImgId = await insertImg({
      providerImageId: 'syn-amber-broken',
      url: 'https://upload.wikimedia.org/synthetic/amber-broken.jpg',
      title: 'Amber Fort Jaipur broken primary',
      state: 'Rajasthan',
      district: 'Jaipur',
      geoConfidence: 'verified_monument',
      status: 'broken'
    });

    const pendingBackupAmberId = await insertImg({
      providerImageId: 'syn-amber-backup-pending',
      url: 'https://upload.wikimedia.org/synthetic/amber-pending-backup.jpg',
      title: 'Amber Fort unapproved backup',
      state: 'Rajasthan',
      district: 'Jaipur',
      geoConfidence: 'unverified',
      status: 'verified',
      reviewStatus: 'pending_review',
      isLocked: false
    });

    const lockedBackupAmberId = await insertImg({
      providerImageId: 'syn-amber-backup-locked',
      url: 'https://upload.wikimedia.org/synthetic/amber-locked-backup.jpg',
      title: 'Amber Fort locked backup',
      state: 'Rajasthan',
      district: 'Jaipur',
      geoConfidence: 'verified_monument',
      status: 'verified',
      reviewStatus: 'manual_approved',
      isLocked: true
    });

    const brokenUdaipurImgId = await insertImg({
      providerImageId: 'syn-udaipur-broken',
      url: 'https://upload.wikimedia.org/synthetic/udaipur-broken.jpg',
      title: 'Udaipur Rajasthan broken primary',
      state: 'Rajasthan',
      district: 'Udaipur',
      geoConfidence: 'district_headquarters',
      status: 'broken'
    });

    const brokenKeralaImgId = await insertImg({
      providerImageId: 'syn-kerala-broken',
      url: 'https://upload.wikimedia.org/synthetic/kerala-broken.jpg',
      title: 'Kerala synthetic broken primary',
      state: 'Kerala',
      district: null,
      geoConfidence: 'regional_landscape',
      status: 'broken'
    });

    const healthyIdukkiImgId = await insertImg({
      providerImageId: 'syn-idukki-healthy',
      url: 'https://upload.wikimedia.org/synthetic/idukki-healthy.jpg',
      title: 'Idukki hills Kerala tea estates',
      state: 'Kerala',
      district: 'Idukki',
      geoConfidence: 'district_headquarters',
      status: 'verified'
    });

    // Entity mappings
    await conn.query(
      `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active) VALUES
       ('tourist_place', NULL, NULL, ?, ?, 'primary', TRUE),
       ('tourist_place', NULL, NULL, ?, ?, 'backup', TRUE),
       ('tourist_place', NULL, NULL, ?, ?, 'primary', TRUE),
       ('tourist_place', NULL, NULL, ?, ?, 'backup', TRUE),
       ('tourist_place', NULL, NULL, ?, ?, 'backup', TRUE),
       ('district', NULL, ?, NULL, ?, 'primary', TRUE),
       ('state', ?, NULL, NULL, ?, 'primary', TRUE),
       ('district', NULL, ?, NULL, ?, 'primary', TRUE)`,
      [
        placeHawa.insertId, brokenHawaImgId,
        placeHawa.insertId, approvedHawaBackupId,
        placeAmber.insertId, brokenAmberImgId,
        placeAmber.insertId, pendingBackupAmberId,
        placeAmber.insertId, lockedBackupAmberId,
        distUdaipur.insertId, brokenUdaipurImgId,
        stKer.insertId, brokenKeralaImgId,
        distIdukki.insertId, healthyIdukkiImgId
      ]
    );

    // Seed 20 extra synthetic gallery items on Jaipur/Idukki so AdminImages has >25 rows for real multi-page pagination
    for (let g = 1; g <= 20; g++) {
      const targetState = g <= 10 ? 'Rajasthan' : 'Kerala';
      const targetDistName = g <= 10 ? 'Jaipur' : 'Idukki';
      const targetDistId = g <= 10 ? distJaipur.insertId : distIdukki.insertId;
      const gImgId = await insertImg({
        providerImageId: `syn-gallery-${g}`,
        url: `https://upload.wikimedia.org/synthetic/gallery-${g}.jpg`,
        title: `${targetDistName} Synthetic View ${g}`,
        state: targetState,
        district: targetDistName,
        geoConfidence: 'district_headquarters',
        status: 'verified'
      });
      await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, display_order, is_active)
         VALUES ('district', NULL, ?, NULL, ?, 'gallery', ?, TRUE)`,
        [targetDistId, gImgId, g]
      );
    }

    // Synthetic curated collections for isolated Homepage carousel verification
    const collections = [
      ['explore', 'Attractions', 'Worth a thousand stories'],
      ['top-places', 'Travel Diaries', 'Most loved destinations'],
      ['home-ut-slider', 'Union Territories', 'Synthetic UTs'],
      ['home-explore-slider', 'Explore Highlights', 'Synthetic explore'],
      ['home-top-slider', 'Top Highlights', 'Synthetic top']
    ];
    const collectionIdMap = {};
    for (const [slug, title, subtitle] of collections) {
      const [colRes] = await conn.query(
        'INSERT INTO destination_collections (slug, title, subtitle) VALUES (?, ?, ?)',
        [slug, title, subtitle]
      );
      collectionIdMap[slug] = colRes.insertId;
    }

    const syntheticPlaces = [
      ['Jaipur City Palace', 'Rajasthan', 'Heritage'],
      ['Munnar Tea Gardens', 'Kerala', 'Nature'],
      ['Pichola Waters', 'Rajasthan', 'Leisure'],
      ['Varkala Cliffs', 'Kerala', 'Coast'],
      ['Chittorgarh Ramparts', 'Rajasthan', 'Heritage'],
      ['Wayanad Peaks', 'Kerala', 'Adventure'],
      ['Jaisalmer Dunes', 'Rajasthan', 'Desert'],
      ['Alleppey Backwaters', 'Kerala', 'Backwaters']
    ];

    for (let i = 0; i < syntheticPlaces.length; i++) {
      const [name, stateName, category] = syntheticPlaces[i];
      await conn.query(
        `INSERT INTO collection_items
         (collection_id, destination_name, state_name, category, image_url, alt_text, description, button_url, display_order)
         VALUES (?, ?, ?, ?, '/images/destination-placeholder.svg', ?, ?, '/explore', ?)`,
        [
          collectionIdMap.explore,
          name,
          stateName,
          category,
          `${name} synthetic view`,
          `Discover ${name} in ${stateName}`,
          i + 1
        ]
      );
      await conn.query(
        `INSERT INTO collection_items
         (collection_id, destination_name, state_name, category, image_url, alt_text, description, button_url, display_order)
         VALUES (?, ?, ?, ?, '/images/destination-placeholder.svg', ?, ?, '/top-places.html', ?)`,
        [
          collectionIdMap['top-places'],
          name,
          stateName,
          category,
          `${name} diary highlight`,
          `${stateName} — ${name}: Explore timeless scenery and culture.`,
          i + 1
        ]
      );
    }

    for (const sliderSlug of ['home-ut-slider', 'home-explore-slider', 'home-top-slider']) {
      for (let i = 0; i < 6; i++) {
        const [name, stateName, category] = syntheticPlaces[i];
        await conn.query(
          `INSERT INTO collection_items
           (collection_id, destination_name, state_name, category, image_url, alt_text, description, button_url, display_order)
           VALUES (?, ?, ?, ?, '/images/destination-placeholder.svg', ?, ?, '/explore', ?)`,
          [collectionIdMap[sliderSlug], name, stateName, category, name, stateName, i + 1]
        );
      }
    }

    return {
      states: { rajasthanId: stRaj.insertId, keralaId: stKer.insertId },
      districts: { jaipurId: distJaipur.insertId, udaipurId: distUdaipur.insertId, idukkiId: distIdukki.insertId },
      places: { hawaMahalId: placeHawa.insertId, amberFortId: placeAmber.insertId },
      images: {
        brokenHawaImgId,
        approvedHawaBackupId,
        brokenAmberImgId,
        pendingBackupAmberId,
        lockedBackupAmberId,
        brokenUdaipurImgId,
        brokenKeralaImgId,
        healthyIdukkiImgId
      }
    };
  } finally {
    conn.release();
  }
}
