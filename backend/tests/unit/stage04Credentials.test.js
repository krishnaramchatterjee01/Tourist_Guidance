import test from 'node:test';
import assert from 'node:assert/strict';
import { credentialFor } from '../../database/stage04/credentials.js';

const bytes = Buffer.alloc(36, 0xff);
bytes[0] = 0xfb;
const synthetic = bytes.toString('base64');

test('B03 Base64 survives the JSON pipe unchanged including + and /', () => {
  const packet = JSON.parse(JSON.stringify({ admin: synthetic }));
  assert.equal(credentialFor(packet, 'admin'), synthetic);
  assert.match(synthetic, /\+.*\//);
});

test('decoded bytes, recoding, padding, whitespace and missing roles fail before driver access', () => {
  for (const value of [bytes, bytes.toString('utf8'), Buffer.from(synthetic).toString('base64'),
    synthetic.toLowerCase().replaceAll('/', '_'), synthetic + '=', ' ' + synthetic, undefined, null, 1]) {
    assert.throws(() => credentialFor({ migration: value }, 'migration'), /representation/);
  }
  assert.throws(() => credentialFor({ admin: synthetic }, 'writer'), /representation/);
  assert.throws(() => credentialFor({ root: synthetic }, 'root'), /representation/);
});

test('no inherited values, accessors or credential echo', () => {
  for (const payload of [Object.create({ admin: synthetic }), { get admin() { assert.fail(); } },
    { admin: synthetic + '!' }]) {
    assert.throws(() => credentialFor(payload, 'admin'), e => e.message.includes('representation') &&
      !e.message.includes(synthetic));
  }
});
