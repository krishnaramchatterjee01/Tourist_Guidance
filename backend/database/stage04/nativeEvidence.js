// Only non-secret, reviewed metadata may enter this journal. No SQL or driver errors.
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hash, operationalRoot, requireStage, schema, uuid } from './disposable.js';

export function journalEntry(seq, batch, event, details = {}) {
  requireStage(!['seq','time','batch','event'].some(key => Object.hasOwn(details,key)), 'reserved journal field');
  return { seq, time: new Date().toISOString(), batch, event, ...details };
}

export function journal(batch, name) {
  const dir = join(operationalRoot(), 'evidence', 'B04-B09');
  requireStage(realpathSync.native(dir) === dir && /^B0[5-9]$/.test(batch) &&
    /^[a-z0-9-]+$/.test(name), 'invalid journal destination');
  const file = join(dir, name + '.jsonl');
  const fd = openSync(file, 'wx');
  const start = performance.now();
  let seq = 0;
  const record = (event, details) => {
    const entry = journalEntry(seq + 1, batch, event, details);
    writeFileSync(fd, JSON.stringify(entry) + '\n');
    fsyncSync(fd);
    seq++;
  };
  record('begin', { uuid, schema, baseline: '007-tls-offline.json' });
  function save(label, snapshot) {
    requireStage(/^[a-z0-9-]+$/.test(label), 'invalid snapshot name');
    const path = join(dir, name + '-' + label + '.json');
    const output = openSync(path, 'wx');
    try {
      writeFileSync(output, JSON.stringify(snapshot));
      fsyncSync(output);
    } finally { closeSync(output); }
    const digest = hash(readFileSync(path));
    requireStage(lstatSync(path).isFile() && hash(JSON.stringify(snapshot)) === digest, 'snapshot mismatch');
    record('snapshot', { label, digest });
    return JSON.parse(readFileSync(path, 'utf8'));
  }
  return { record, save, finish(verdict, next) {
    const ms = Math.round(performance.now() - start);
    record('finish', { verdict, next, ms });
    closeSync(fd);
    console.log(JSON.stringify({ verdict, next, ms, journal: name, sha256: hash(readFileSync(file)) }));
  } };
}
