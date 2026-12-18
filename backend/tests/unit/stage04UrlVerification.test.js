import {test} from 'node:test';
import assert from 'node:assert/strict';
import {short,long,requireForwardType,evolutionInput,evolvedModel} from '../../database/stage04/urlVerification.js';
test('synthetic limits and multibyte lengths',()=>{
  assert.deepEqual(short.map(s=>s===null ? null : Array.from(s).length),[null,0,25,270,308,499,500]);
  assert.deepEqual(long.map(s=>Array.from(s).length),[501,571,574,622,938,4096]);
  assert.ok(long.every(s=>Buffer.byteLength(s)>Array.from(s).length && s.includes('%20')));
});
test('fixed four blocks and forward-only shape',()=>{
  assert.equal(evolutionInput().statements.length,4);
  assert.throws(()=>requireForwardType('varchar(500)'),/destructive/);
  const model=evolvedModel();
  assert.equal(model.accommodations.columns.find(c=>c.name==='image_url').type,'varchar(500)');
  assert.equal(model.states.columns[8].type,'text');
});
