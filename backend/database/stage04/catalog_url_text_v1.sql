ALTER TABLE states
  MODIFY COLUMN image_url TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  MODIFY COLUMN hero_image_url TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL;

ALTER TABLE districts
  MODIFY COLUMN image_url TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  MODIFY COLUMN hero_image_url TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL;

ALTER TABLE tourist_places
  MODIFY COLUMN image_url TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL;

ALTER TABLE collection_items
  MODIFY COLUMN image_url TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL;
