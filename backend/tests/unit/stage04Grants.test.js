import test from 'node:test';
import assert from 'node:assert/strict';
import { requireGrants } from '../../database/stage04/recovery.js';

const account = '\x60stage04_migrator\x60@\x60127.0.0.1\x60';
const scope = '\x60explore\\_india\\_phase5\\_test\x60.*';
const table = '\x60explore_india_phase5_test\x60.\x60states\x60';
const grant = (rights,object=scope) => 'GRANT '+rights+' ON '+object+' TO '+account;
const baseline = [grant('USAGE','*.*'),grant('CREATE','\x60explore\\_india\\_stage04\\_disposable\\_test\x60.*')];
const group = grant('CREATE, REFERENCES');
const expected = [...baseline,grant('CREATE'),grant('REFERENCES')];
const reject = (...rows) => assert.throws(()=>requireGrants([...baseline,...rows],expected),/STAGE04/);

test('01 grouped and separate schema privileges are equivalent',()=>requireGrants([...baseline,group],expected));
test('02 privilege and row order are immaterial',()=>requireGrants([grant('REFERENCES, CREATE'),...baseline],expected));
test('03 missing CREATE rejected',()=>reject(grant('REFERENCES')));
test('04 additional privilege rejected',()=>reject(grant('INSERT, REFERENCES, CREATE')));
test('05 wrong principal rejected',()=>reject(group.replace('migrator','writer')));
test('06 wrong host rejected',()=>reject(group.replace('127.0.0.1','localhost')));
test('07 different schema rejected',()=>reject(group.replace('phase5','phase6')));
test('08 global escalation rejected',()=>reject(group,grant('CREATE','*.*')));
test('09 table and column scope stay distinct',()=>{
  reject(group,grant('SELECT',table));
  reject(group,grant('UPDATE (\x60slug\x60)',table));
  requireGrants([grant('SELECT (\x60slug\x60, \x60name\x60), UPDATE (\x60id\x60)',table)],
    [grant('SELECT (\x60name\x60)',table),grant('UPDATE (\x60id\x60), SELECT (\x60slug\x60)',table)]);
  assert.throws(()=>requireGrants([grant('SELECT',table)],[grant('SELECT (\x60id\x60)',table)]));
});
test('10 grant option rejected',()=>reject(group+' WITH GRANT OPTION'));
test('11 escape sequences remain literal and exact',()=>{
  requireGrants([group],[grant('CREATE'),grant('REFERENCES')]);
  reject(group.replace('\\_','\\\\_'));
});
test('12 wildcard scopes rejected',()=>{
  reject(group.replace('\\_','_'));
  reject(group.replace('\\_','%'));
});
test('13 role and proxy authority rejected',()=>{
  reject(group,'GRANT \x60admin\x60@\x60%\x60 TO '+account);
  reject(group,'GRANT PROXY ON '+account+' TO '+account);
});
test('14 malformed or unreviewed syntax fails closed',()=>{
  for (const bad of ['ALL PRIVILEGES','CREATE, ','SELECT ()','CREATE /*comment*/','CREATE,, REFERENCES','SUPER']) reject(grant(bad));
  reject(group+';');
  reject(group,group);
});
test('15 revocation restores exact baseline',()=>requireGrants(baseline.toReversed(),baseline));
test('16 no removal or expansion of original grants',()=>{
  assert.throws(()=>requireGrants([baseline[0],group],expected));
  assert.throws(()=>requireGrants([...baseline,group],baseline));
});
