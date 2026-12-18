// Run from the repository root. Only inspected files may be selected.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';

const unit = [
  'migrationPolicy', 'databasePolicy', 'stage04Foundation', 'stage04UrlEvolution',
  'stage04Credentials', 'stage04Reconstruction', 'stage04Grants', 'stage04UrlVerification',
  'stage04Outbox010', 'stage04Native011', 'stage04InstallerRecovery',
  'stage04Producer', 'stage04Broker', 'stage04Outcome'
];
const broader = ['ctdmsPhase4Unit', 'ctdmsPhase5Unit'];
const [run, ...selected] = process.argv.slice(2);
assert.ok(run && /^[a-z0-9_-]{1,32}$/i.test(run));
const allowed = [...unit, ...broader];
const suites = selected.length ? selected : allowed;
assert.ok(new Set(suites).size === suites.length && suites.every(name => allowed.includes(name)));
const directory = 'backend/database/backups/b10-b12';
mkdirSync(directory, {recursive:true});
assert.ok(!lstatSync(directory).isSymbolicLink());
const filename = name => join(directory, run + '-' + name + '.tap');
assert.ok(suites.every(name => !existsSync(filename(name))), 'Use a new evidence label');
const guard = [
  "import net from 'node:net'; import dns from 'node:dns';",
  "import { registerHooks, syncBuiltinESMExports } from 'node:module';",
  "const deny = () => { throw Error('Stage 04 offline boundary'); };",
  'net.Socket.prototype.connect = net.Server.prototype.listen = net.createConnection = net.connect = deny;',
  'globalThis.fetch = dns.lookup = dns.promises.lookup = deny; syncBuiltinESMExports();',
  "registerHooks({ resolve(name, ctx, next) { if(name === 'dotenv') return { shortCircuit:true,",
  "url:'data:text/javascript,export%20default%20%7Bconfig()%7B%7D%7D' }; return next(name,ctx); } });"
].join('\n');
const env = Object.fromEntries(['SystemRoot','TEMP','TMP','WINDIR','COMSPEC']
  .filter(k => process.env[k]).map(k => [k,process.env[k]]));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const summary = [];
for (const suite of suites) {
  const file = 'backend/tests/' + (unit.includes(suite) ? 'unit' : 'integration') + '/' + suite + '.test.js';
  const childEnv = { ...env };
  // Only getPoolConfig() needs a syntactically valid, synthetic B02 profile.
  if (suite === 'ctdmsPhase5Unit') Object.assign(childEnv, {
    DB_ENVIRONMENT:'INDEPENDENT_DISPOSABLE_ENVIRONMENT', APP_ROLE:'public_api',
    DISPOSABLE_DB_HOST:'127.0.0.1', DISPOSABLE_DB_PORT:'13306', DISPOSABLE_DB_USER:'stage04_reader',
    DISPOSABLE_DB_NAME:'explore_india_stage04_disposable_test', DISPOSABLE_DB_PASSWORD:'offline-placeholder',
    DISPOSABLE_DB_SERVER_UUID:'12345678-1234-1234-1234-123456789abc',
    DISPOSABLE_DB_DATA_DIRECTORY:'D:/Offline/ExploreIndia/ctdms-stage04-mysql/data'
  });
  const args = ['--import=data:text/javascript,' + encodeURIComponent(guard), '--test',
    '--test-concurrency=1', '--test-reporter=tap', file];
  const result = spawnSync(process.execPath, args, {
    windowsHide:true, env:childEnv, timeout:120000, encoding:'utf8', maxBuffer:4*1024*1024
  });
  const tap = result.stdout ?? '';
  const path = filename(suite);
  writeFileSync(path,tap,{flag:'wx',flush:true});
  assert.equal(hash(readFileSync(path)),hash(tap));
  const counts = Object.fromEntries([...tap.matchAll(/^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)/gm)]
    .map(m => [m[1],Number(m[2])]));
  const names = [...tap.matchAll(/^\s*# Subtest: (.+)$/gm)].map(m => m[1]);
  const good = result.status === 0 && !result.stderr && counts.tests > 0 && counts.tests === counts.pass &&
    counts.tests + counts.suites === names.length && new Set(names).size === names.length &&
    ['fail','skipped','todo','cancelled'].every(k => counts[k] === 0);
  const record = {suite, ...counts, names, good, exit:result.status, tap:hash(tap), source:hash(readFileSync(file))};
  summary.push(record);
  console.log(suite, counts.pass, '/', counts.tests, good ? 'PASS' : 'REVIEW');
  if (!good) process.exitCode = 1;
}
writeFileSync(join(directory,run+'-results.json'),JSON.stringify({
  node:process.version, utc:new Date().toISOString(), summary
},null,2),{flag:'wx',flush:true});
