import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PUBLIC_PLACEHOLDER_URL,
  LEGACY_BROKEN_PLACEHOLDER,
  TERMINAL_FALLBACK,
  normalizeFrontendImageUrl,
  isPlaceholderUrl,
  buildImageCandidates,
  advanceCandidateState,
  buildChainKey,
  resolveChainStateReset,
  isStaleImageEvent,
  getEntityImageProps
} from '../src/utils/imageFallbackCore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Frontend CIMS Image Fallback, Attribution, & Deduplication Suite', () => {
  test('Canonical public placeholder SVG file exists physically in frontend/public/images/', () => {
    const svgPath = path.resolve(__dirname, '../public/images/destination-placeholder.svg');
    assert.equal(fs.existsSync(svgPath), true, 'Expected destination-placeholder.svg in public/images/');
    const oldMissingPath = path.resolve(__dirname, '../public/assets/images/destination-placeholder.svg');
    assert.equal(fs.existsSync(oldMissingPath), false, 'Legacy path should not be relied upon');
  });

  test('Legacy /assets/images/destination-placeholder.svg is normalized to valid /images/destination-placeholder.svg', () => {
    assert.equal(PUBLIC_PLACEHOLDER_URL, '/images/destination-placeholder.svg');
    assert.equal(
      normalizeFrontendImageUrl(LEGACY_BROKEN_PLACEHOLDER),
      '/images/destination-placeholder.svg'
    );
    assert.equal(isPlaceholderUrl(LEGACY_BROKEN_PLACEHOLDER), true);
    assert.equal(isPlaceholderUrl('/images/destination-placeholder.svg'), true);
  });

  test('Multi-tier fallback chain orders primary -> backup -> local -> placeholder -> terminal and updates attribution/ID', () => {
    const chain = buildImageCandidates({
      src: 'https://upload.wikimedia.org/primary.jpg',
      onlineImageId: 101,
      provider: 'wikimedia',
      photographer: 'Primary Author',
      license: 'CC BY 4.0',
      attribution: 'Photo by Primary Author',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Primary.jpg',
      backupImage: 'https://upload.wikimedia.org/backup.jpg',
      backupOnlineImageId: 202,
      backupProvider: 'openverse',
      backupPhotographer: 'Backup Author',
      backupLicense: 'CC0',
      backupAttribution: 'Photo by Backup Author',
      backupSourcePageUrl: 'https://openverse.org/image/202',
      fallbackSrc: '/images/local-fallback.jpg',
      defaultFallback: '/images/destination-placeholder.svg'
    });

    assert.equal(chain[0].tier, 'primary');
    assert.equal(chain[0].onlineImageId, 101);
    assert.equal(chain[0].photographer, 'Primary Author');
    assert.equal(chain[0].isOnline, true);

    assert.equal(chain[1].tier, 'backup');
    assert.equal(chain[1].onlineImageId, 202);
    assert.equal(chain[1].photographer, 'Backup Author');
    assert.equal(chain[1].license, 'CC0');
    assert.equal(chain[1].isOnline, true);

    assert.equal(chain[2].tier, 'local');
    assert.equal(chain[2].onlineImageId, null);
    assert.equal(chain[2].photographer, null);
    assert.equal(chain[2].isOnline, false);

    assert.equal(chain[3].tier, 'placeholder');
    assert.equal(chain[3].url, '/images/destination-placeholder.svg');
    assert.equal(chain[3].onlineImageId, null);
    assert.equal(chain[3].attribution, null);
    assert.equal(chain[3].isPlaceholder, true);

    assert.equal(chain[4].tier, 'terminal');
    assert.equal(chain[4].url, TERMINAL_FALLBACK);
    assert.equal(chain[4].isPlaceholder, true);
  });

  test('Candidate exhaustion prevents infinite onError loops and deduplicates identical URLs', () => {
    const chain = buildImageCandidates({
      src: 'https://upload.wikimedia.org/same.jpg',
      backupImage: 'https://upload.wikimedia.org/same.jpg',
      fallbackSrc: LEGACY_BROKEN_PLACEHOLDER,
      defaultFallback: '/images/destination-placeholder.svg'
    });

    assert.equal(
      chain.filter((c) => c.url === 'https://upload.wikimedia.org/same.jpg').length,
      1,
      'Duplicate URL between primary and backup should be collapsed'
    );

    let state = { candidateIndex: 0, failedUrls: [] };
    for (let i = 0; i < 10; i += 1) {
      state = advanceCandidateState(state, chain);
    }

    assert.equal(state.candidateIndex, chain.length - 1);
    assert.equal(chain[state.candidateIndex].tier, 'terminal');
  });

  test('getEntityImageProps extracts complete CIMS IDs, attribution, and backup metadata', () => {
    const props = getEntityImageProps({
      onlineImageId: 333,
      provider: 'wikimedia',
      photographer: 'Test Photographer',
      license: 'CC BY-SA 4.0',
      attribution: 'Attribution String',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
      backupImage: 'https://upload.wikimedia.org/backup.jpg',
      backupOnlineImageId: 444,
      backupPhotographer: 'Backup Name'
    });

    assert.equal(props.onlineImageId, 333);
    assert.equal(props.backupOnlineImageId, 444);
    assert.equal(props.photographer, 'Test Photographer');
    assert.equal(props.backupPhotographer, 'Backup Name');
  });

  test('Fallback state resets when entity/source changes and discards stale image events', () => {
    const chainKeyA = buildChainKey({
      src: 'https://upload.wikimedia.org/district-a.jpg',
      backupImage: 'https://upload.wikimedia.org/district-a-backup.jpg',
      onlineImageId: 11
    });
    const chainKeyB = buildChainKey({
      src: 'https://upload.wikimedia.org/district-b.jpg',
      backupImage: 'https://upload.wikimedia.org/district-b-backup.jpg',
      onlineImageId: 22
    });

    const erroredStateA = {
      chainKey: chainKeyA,
      candidateIndex: 2,
      failedUrls: ['https://upload.wikimedia.org/district-a.jpg']
    };

    assert.deepEqual(resolveChainStateReset(erroredStateA, chainKeyA), erroredStateA);

    const resetStateB = resolveChainStateReset(erroredStateA, chainKeyB);
    assert.equal(resetStateB.chainKey, chainKeyB);
    assert.equal(resetStateB.candidateIndex, 0);
    assert.deepEqual(resetStateB.failedUrls, []);

    // Late error or load from old entity A or old URL must be discarded as stale
    assert.equal(
      isStaleImageEvent({
        activeChainKey: chainKeyB,
        eventChainKey: chainKeyA,
        activeUrl: 'https://upload.wikimedia.org/district-b.jpg',
        eventSrc: 'https://upload.wikimedia.org/district-a.jpg'
      }),
      true
    );
    assert.equal(
      isStaleImageEvent({
        activeChainKey: chainKeyB,
        eventChainKey: chainKeyB,
        activeUrl: 'https://upload.wikimedia.org/district-b-backup.jpg',
        eventSrc: 'https://upload.wikimedia.org/district-b.jpg'
      }),
      true
    );
    assert.equal(
      isStaleImageEvent({
        activeChainKey: chainKeyB,
        eventChainKey: chainKeyB,
        activeUrl: 'https://upload.wikimedia.org/district-b.jpg',
        eventSrc: 'https://upload.wikimedia.org/district-b.jpg'
      }),
      false
    );
  });

  test('Identity and attribution stay synchronized at every tier and clear cleanly when reaching placeholder or terminal', () => {
    const chain = buildImageCandidates({
      src: 'https://upload.wikimedia.org/primary-kerala.jpg',
      onlineImageId: 901,
      photographer: 'Alice',
      license: 'CC BY 4.0',
      attribution: 'Photo by Alice (CC BY 4.0)',
      backupImage: 'https://upload.wikimedia.org/backup-kerala.jpg',
      backupOnlineImageId: 902,
      backupPhotographer: 'Bob',
      backupLicense: 'CC0',
      backupAttribution: 'Photo by Bob (CC0)'
    });

    let state = { candidateIndex: 0, failedUrls: [] };
    assert.equal(chain[state.candidateIndex].onlineImageId, 901);
    assert.equal(chain[state.candidateIndex].photographer, 'Alice');

    state = advanceCandidateState(state, chain); // backup
    assert.equal(chain[state.candidateIndex].tier, 'backup');
    assert.equal(chain[state.candidateIndex].onlineImageId, 902);
    assert.equal(chain[state.candidateIndex].photographer, 'Bob');

    state = advanceCandidateState(state, chain); // placeholder
    assert.equal(chain[state.candidateIndex].tier, 'placeholder');
    assert.equal(chain[state.candidateIndex].onlineImageId, null);
    assert.equal(chain[state.candidateIndex].photographer, null);
    assert.equal(chain[state.candidateIndex].attribution, null);

    state = advanceCandidateState(state, chain); // terminal fallback when placeholder fails
    assert.equal(chain[state.candidateIndex].tier, 'terminal');
    assert.equal(chain[state.candidateIndex].url, TERMINAL_FALLBACK);
    assert.equal(chain[state.candidateIndex].onlineImageId, null);
  });
});
