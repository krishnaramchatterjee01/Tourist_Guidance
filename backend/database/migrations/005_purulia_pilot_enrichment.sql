-- ============================================================
-- Explore India — District & Tourist Spot Enrichment Schema
-- Migration 005: Multi-dimensional Tourism Verification,
--   Accessibility, Safety Advisories, Geo-Verification,
--   Accommodations, & Citations (Pilot: Purulia, Reusable India-wide)
-- Character Set: utf8mb4 | Collation: utf8mb4_unicode_ci
-- NOTE: Does not hardcode `USE <db>` so it executes safely on both
--       isolated disposable test DBs and approved target DBs.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Extend districts with dedicated About overview field
-- ------------------------------------------------------------
ALTER TABLE districts
  ADD COLUMN about_description TEXT NULL AFTER full_description;

-- ------------------------------------------------------------
-- 2. Extend tourist_places with multi-dimensional verification,
--    aliases, geo-pinning, accessibility, safety, & classification
-- ------------------------------------------------------------
ALTER TABLE tourist_places
  ADD COLUMN bengali_name VARCHAR(200) NULL AFTER name,
  ADD COLUMN alternative_names JSON NULL AFTER bengali_name,
  ADD COLUMN administrative_block VARCHAR(120) NULL AFTER district_id,
  ADD COLUMN nearest_town_village VARCHAR(150) NULL AFTER location,
  ADD COLUMN parent_place_slug VARCHAR(150) NULL AFTER nearest_town_village,
  ADD COLUMN secondary_categories JSON NULL AFTER category,
  ADD COLUMN is_popular BOOLEAN NOT NULL DEFAULT FALSE AFTER badge,
  ADD COLUMN is_offbeat BOOLEAN NOT NULL DEFAULT FALSE AFTER is_popular,
  ADD COLUMN is_top_rated BOOLEAN NOT NULL DEFAULT FALSE AFTER is_offbeat,
  ADD COLUMN rating_value DECIMAL(3,2) NULL AFTER is_top_rated,
  ADD COLUMN rating_scale DECIMAL(3,1) NULL AFTER rating_value,
  ADD COLUMN rating_source VARCHAR(150) NULL AFTER rating_scale,
  ADD COLUMN rating_review_count INT NULL AFTER rating_source,
  ADD COLUMN rating_last_checked DATE NULL AFTER rating_review_count,
  ADD COLUMN latitude DECIMAL(10,7) NULL AFTER map_url,
  ADD COLUMN longitude DECIMAL(10,7) NULL AFTER latitude,
  ADD COLUMN map_verification_status ENUM('verified_pin','verified_entrance','map_search_only','unverified') NOT NULL DEFAULT 'map_search_only' AFTER longitude,
  ADD COLUMN google_place_id VARCHAR(150) NULL AFTER map_verification_status,
  ADD COLUMN directions_enabled BOOLEAN NOT NULL DEFAULT TRUE AFTER google_place_id,
  ADD COLUMN physical_accessibility ENUM('easy','moderate','difficult','unknown') NOT NULL DEFAULT 'unknown' AFTER directions_enabled,
  ADD COLUMN public_access_status ENUM('open','permission_required','seasonal','temporarily_closed','restricted','unconfirmed') NOT NULL DEFAULT 'unconfirmed' AFTER physical_accessibility,
  ADD COLUMN travel_advisory_status ENUM('none_identified','precautions_required','significant_hazards','visit_not_recommended','insufficient_info') NOT NULL DEFAULT 'insufficient_info' AFTER public_access_status,
  ADD COLUMN publication_status ENUM('publishable','publishable_with_advisory','informational_only','pending_verification','rejected_merged') NOT NULL DEFAULT 'publishable' AFTER travel_advisory_status,
  ADD COLUMN decision_reason TEXT NULL AFTER publication_status,
  ADD COLUMN about_text TEXT NULL AFTER description,
  ADD COLUMN history_text TEXT NULL AFTER about_text,
  ADD COLUMN cultural_natural_significance TEXT NULL AFTER history_text,
  ADD COLUMN local_legends TEXT NULL AFTER cultural_natural_significance,
  ADD COLUMN things_to_do JSON NULL AFTER highlights,
  ADD COLUMN local_food_culture TEXT NULL AFTER things_to_do,
  ADD COLUMN nearby_attractions_json JSON NULL AFTER local_food_culture,
  ADD COLUMN visitor_info_json JSON NULL AFTER best_time_to_visit,
  ADD COLUMN transport_info_json JSON NULL AFTER visitor_info_json,
  ADD COLUMN accessibility_details_json JSON NULL AFTER transport_info_json,
  ADD COLUMN safety_notes TEXT NULL AFTER accessibility_details_json,
  ADD COLUMN budget_info_json JSON NULL AFTER safety_notes,
  ADD COLUMN verification_metadata_json JSON NULL AFTER budget_info_json,
  ADD INDEX idx_places_pub_status (district_id, publication_status),
  ADD INDEX idx_places_offbeat (district_id, is_offbeat),
  ADD INDEX idx_places_top_rated (district_id, is_top_rated),
  ADD INDEX idx_places_block (district_id, administrative_block);

-- ------------------------------------------------------------
-- 3. Reusable Accommodations Registry (zone & entity-linked)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accommodations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  source_id VARCHAR(120) NOT NULL UNIQUE,
  state_id INT NOT NULL,
  district_id INT NOT NULL,
  zone_name VARCHAR(150) NOT NULL,
  name VARCHAR(200) NOT NULL,
  accommodation_type VARCHAR(100) NOT NULL,
  operator_name VARCHAR(200) NULL,
  registration_info VARCHAR(255) NULL,
  address TEXT NULL,
  pincode VARCHAR(20) NULL,
  phone VARCHAR(80) NULL,
  email VARCHAR(150) NULL,
  official_website VARCHAR(500) NULL,
  booking_url VARCHAR(500) NULL,
  google_maps_url VARCHAR(500) NULL,
  image_url VARCHAR(500) NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  rating_value DECIMAL(3,2) NULL,
  rating_source VARCHAR(150) NULL,
  review_count INT NULL,
  tariff_range VARCHAR(120) NULL,
  published_facilities_json JSON NULL,
  safety_evidence_json JSON NULL,
  verification_status ENUM('verified_operational','operator_listed','unverified') NOT NULL DEFAULT 'operator_listed',
  last_verified_at DATE NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_acc_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE CASCADE,
  CONSTRAINT fk_acc_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE,
  INDEX idx_acc_district_zone (district_id, zone_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- 4. Many-to-Many Mapping between Tourist Places & Accommodations
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tourist_place_accommodations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  place_id INT NOT NULL,
  accommodation_id INT NOT NULL,
  distance_km DECIMAL(6,2) NULL,
  distance_notes VARCHAR(255) NULL,
  UNIQUE KEY uk_place_acc (place_id, accommodation_id),
  CONSTRAINT fk_tpa_place FOREIGN KEY (place_id) REFERENCES tourist_places(id) ON DELETE CASCADE,
  CONSTRAINT fk_tpa_acc FOREIGN KEY (accommodation_id) REFERENCES accommodations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- 5. Field-Level Citations & Research Source Registry
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tourist_place_sources (
  id INT AUTO_INCREMENT PRIMARY KEY,
  place_id INT NOT NULL,
  source_title VARCHAR(255) NOT NULL,
  source_url VARCHAR(1000) NULL,
  publisher VARCHAR(200) NOT NULL,
  source_type VARCHAR(80) NOT NULL,
  publication_date VARCHAR(50) NULL,
  accessed_at DATE NOT NULL,
  last_verified_at DATE NOT NULL,
  supported_fields_json JSON NULL,
  limitations TEXT NULL,
  CONSTRAINT fk_tps_place FOREIGN KEY (place_id) REFERENCES tourist_places(id) ON DELETE CASCADE,
  INDEX idx_tps_place (place_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
