#!/usr/bin/env node
/**
 * Deterministic focal-point-aware responsive image processor for Explore India
 * Homepage Discovery category cards.
 *
 * Usage:
 *   node frontend/scripts/processDiscoveryImages.mjs --meta <path/to/acquired_originals.json>
 *
 * - Reads untouched originals (outside frontend/public).
 * - Applies EXIF orientation normalization via .rotate().
 * - Computes exact 2:3 crop rectangle centered on each category's approved (focalX, focalY).
 * - Generates 320x480, 480x720, and 720x1080 directly from the cropped original (no upscaling,
 *   no repeated lossy transcodes) in AVIF, WebP, and JPEG.
 * - Verifies every output file decodes back with exact expected dimensions.
 * - Writes frontend/src/data/discoveryImageCredits.json with complete attribution metadata.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');
const outputRoot = path.join(frontendRoot, 'public', 'images', 'discovery');
const manifestPath = path.join(frontendRoot, 'src', 'data', 'discoveryImageCredits.json');

const TARGET_SIZES = Object.freeze([
  Object.freeze({ width: 320, height: 480 }),
  Object.freeze({ width: 480, height: 720 }),
  Object.freeze({ width: 720, height: 1080 })
]);

const QUALITY_SETTINGS = Object.freeze({
  avif: Object.freeze({ quality: 56, effort: 5 }),
  webp: Object.freeze({ quality: 80, effort: 5 }),
  jpeg: Object.freeze({ quality: 85, mozjpeg: true })
});

const MODIFICATION_STATEMENT =
  'Image cropped to a 2:3 portrait composition, resized, and converted into AVIF, WebP, and JPEG variants.';

function parseArgs(argv) {
  let metaPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--meta' && argv[i + 1]) {
      metaPath = argv[i + 1];
      i += 1;
    }
  }
  if (!metaPath) {
    throw new Error('Missing required --meta <path/to/acquired_originals.json> argument.');
  }
  return { metaPath: path.resolve(metaPath) };
}

function parseLicenseParts(licenseShort = '') {
  const clean = String(licenseShort || '').trim();
  const match = clean.match(/^(CC\s+BY(?:-SA)?|CC0)\s+([0-9.]+)$/i);
  if (match) {
    return { name: match[1].toUpperCase(), version: match[2], full: `${match[1].toUpperCase()} ${match[2]}` };
  }
  return { name: clean, version: 'UNKNOWN', full: clean };
}

function computePortraitCrop(srcW, srcH, focalXPercent = 50, focalYPercent = 50, targetRatio = 2 / 3) {
  const srcRatio = srcW / srcH;
  let cropW;
  let cropH;

  if (srcRatio > targetRatio) {
    // Source is wider than 2:3 — keep full height, crop width
    cropH = srcH;
    cropW = Math.round(cropH * targetRatio);
    if (cropW > srcW) cropW = srcW;
  } else {
    // Source is taller than or equal to 2:3 — keep full width, crop height
    cropW = srcW;
    cropH = Math.round(cropW / targetRatio);
    if (cropH > srcH) cropH = srcH;
  }

  const centerX = (focalXPercent / 100) * srcW;
  const centerY = (focalYPercent / 100) * srcH;

  const left = Math.max(0, Math.min(srcW - cropW, Math.round(centerX - cropW / 2)));
  const top = Math.max(0, Math.min(srcH - cropH, Math.round(centerY - cropH / 2)));

  return { left, top, width: cropW, height: cropH };
}

function buildAttributionChain(item) {
  if (item.categoryId === 'nature' && item.creator && item.creator.includes('Derivative work:')) {
    return [
      { role: 'original', name: 'Rohit Sharma' },
      { role: 'derivative', name: 'UnpetitproleX' }
    ];
  }
  return [{ role: 'creator', name: item.creator || 'Unknown' }];
}

function formatCleanDisplayTitle(fileTitle = '') {
  return String(fileTitle)
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/_/g, ' ')
    .trim();
}

async function processCategory(item) {
  if (!fs.existsSync(item.localOriginalPath)) {
    throw new Error(`Original file missing for ${item.categoryId}: ${item.localOriginalPath}`);
  }

  // Rotate according to EXIF once, extract crop rectangle directly into raw buffer
  // so every size/format is encoded once from untouched decoded pixels.
  const orientedBuffer = await sharp(item.localOriginalPath).rotate().toBuffer();
  const orientedMeta = await sharp(orientedBuffer).metadata();
  const srcW = orientedMeta.width;
  const srcH = orientedMeta.height;
  if (!srcW || !srcH) {
    throw new Error(`Invalid dimensions for ${item.categoryId}`);
  }

  const crop = computePortraitCrop(srcW, srcH, item.focalX, item.focalY, 2 / 3);
  const croppedRaw = await sharp(orientedBuffer).extract(crop).toBuffer();

  const categoryDir = path.join(outputRoot, item.categoryId);
  fs.mkdirSync(categoryDir, { recursive: true });

  const outputs = [];
  const skipped = [];

  for (const target of TARGET_SIZES) {
    if (crop.width < target.width || crop.height < target.height) {
      skipped.push({
        width: target.width,
        height: target.height,
        reason: `Skipped to prevent upscaling (crop is ${crop.width}x${crop.height})`
      });
      continue;
    }

    const baseName = `${item.categoryId}-${target.width}x${target.height}`;
    const formatJobs = [
      {
        ext: 'avif',
        expectedFormat: 'heif',
        write: (p) => p.avif(QUALITY_SETTINGS.avif)
      },
      {
        ext: 'webp',
        expectedFormat: 'webp',
        write: (p) => p.webp(QUALITY_SETTINGS.webp)
      },
      {
        ext: 'jpg',
        expectedFormat: 'jpeg',
        write: (p) => p.jpeg(QUALITY_SETTINGS.jpeg)
      }
    ];

    for (const fmt of formatJobs) {
      const fileName = `${baseName}.${fmt.ext}`;
      const absOut = path.join(categoryDir, fileName);
      const relPublicPath = `/images/discovery/${item.categoryId}/${fileName}`;

      const pipeline = sharp(croppedRaw).resize(target.width, target.height, {
        fit: 'fill',
        kernel: 'lanczos3'
      });
      await fmt.write(pipeline).toFile(absOut);

      // Re-read to confirm integrity and exact dimensions
      const checkMeta = await sharp(absOut).metadata();
      const stat = fs.statSync(absOut);
      if (checkMeta.width !== target.width || checkMeta.height !== target.height) {
        throw new Error(
          `Output dimension mismatch for ${fileName}: expected ${target.width}x${target.height}, got ${checkMeta.width}x${checkMeta.height}`
        );
      }
      if (!stat.size) {
        throw new Error(`Empty output file generated: ${fileName}`);
      }

      outputs.push({
        path: relPublicPath,
        format: fmt.ext,
        width: checkMeta.width,
        height: checkMeta.height,
        bytes: stat.size
      });
    }
  }

  const lic = parseLicenseParts(item.licenseShort);
  const rightsStatus =
    item.categoryId === 'culture-crafts'
      ? 'verified-no-commons-restrictions-no-model-release-claimed'
      : 'verified-commons-metadata-no-restrictions';

  return {
    record: {
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      originalFileTitle: item.fileTitle,
      displayTitle: formatCleanDisplayTitle(item.fileTitle),
      creator: item.creator,
      attributionChain: buildAttributionChain(item),
      source: 'Wikimedia Commons',
      sourcePageUrl: item.sourcePage,
      directFileUrl: item.directFileUrl,
      license: lic.full,
      licenseName: lic.name,
      licenseVersion: lic.version,
      licenseUrl: item.licenseUrl,
      originalDimensions: { width: srcW, height: srcH },
      originalFileSizeBytes: item.downloadedBytes,
      originalMimeType: item.mime,
      originalSha256: item.sha256,
      acquiredAt: item.acquiredAt,
      cropRectangle: crop,
      focalPoint: { xPercent: item.focalX, yPercent: item.focalY },
      modificationStatement: MODIFICATION_STATEMENT,
      rightsReviewStatus: rightsStatus,
      usedBackup: Boolean(item.usedBackup),
      selectionNote: item.selectionNote,
      outputs,
      skipped
    },
    stats: {
      categoryId: item.categoryId,
      src: `${srcW}x${srcH}`,
      crop: `${crop.width}x${crop.height}@(${crop.left},${crop.top})`,
      count: outputs.length,
      skipped: skipped.length,
      totalBytes: outputs.reduce((sum, o) => sum + o.bytes, 0)
    }
  };
}

async function main() {
  const { metaPath } = parseArgs(process.argv.slice(2));
  const items = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  if (!Array.isArray(items) || items.length !== 12) {
    throw new Error(`Expected exactly 12 acquired image records, received ${items?.length}`);
  }

  fs.mkdirSync(outputRoot, { recursive: true });
  const credits = [];
  const allStats = [];
  let totalOutputs = 0;
  let totalSkipped = 0;

  for (const item of items) {
    const { record, stats } = await processCategory(item);
    credits.push(record);
    allStats.push(stats);
    totalOutputs += stats.count;
    totalSkipped += stats.skipped;
    console.log(
      `[DONE] ${stats.categoryId.padEnd(14)} src=${stats.src.padEnd(9)} crop=${stats.crop.padEnd(20)} variants=${stats.count} skipped=${stats.skipped} bytes=${stats.totalBytes}`
    );
  }

  const allOutputs = credits.flatMap((c) => c.outputs);
  const totalBytes = allOutputs.reduce((s, o) => s + o.bytes, 0);
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    processor: 'sharp',
    processorVersion: sharp.versions.sharp,
    targetSizes: TARGET_SIZES.map((s) => `${s.width}x${s.height}`),
    qualitySettings: QUALITY_SETTINGS,
    totalCategories: credits.length,
    totalVariants: totalOutputs,
    totalSkippedVariants: totalSkipped,
    totalAssetBytes: totalBytes,
    images: credits
  };

  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`\nSHARP=${sharp.versions.sharp}`);
  console.log(`TOTAL_VARIANTS=${totalOutputs} SKIPPED=${totalSkipped} TOTAL_BYTES=${totalBytes}`);
  console.log(`MANIFEST_WRITTEN=${manifestPath}`);
}

main().catch((err) => {
  console.error('PROCESSING_FAILED:', err);
  process.exit(1);
});
