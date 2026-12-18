import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { manifest, inspectInputs, inspectSql } from '../migrations/controlled/migrationPolicy.js';
import { requireHistoryThrough } from './urlEvolution.js';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function check(ok, reason) {
  if (!ok) throw new Error('STAGE04: ' + reason);
}

export function pinnedInput(id) {
  const item = manifest.find(entry => entry.id === id);
  check(item, 'unknown migration');
  const path = fileURLToPath(new URL('../migrations/' + item.path, import.meta.url));
  const stat = lstatSync(path);
  check(stat.isFile() && stat.nlink === 1 && realpathSync.native(path) === path, 'unsafe input');
  const raw = readFileSync(path);
  check([item.gitSha256, item.checkoutSha256].includes(digest(raw)), 'digest mismatch');
  return raw;
}

// The B01 lexer independently rejects mode-sensitive quotes, executable comments,
// qualified names and unsupported directives. Only locate boundaries after that check.
export function boundaries(sql) {
  const { statementCount } = inspectSql(sql);
  const pieces = [];
  const tokens = /--(?=\s)[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|\x60[^\x60]*\x60|;/g;
  let start = 0;
  for (const match of sql.matchAll(tokens)) {
    if (match[0] !== ';') continue;
    const part = sql.slice(start, match.index + 1);
    check(inspectSql(part).statementCount === 1, 'ambiguous statement');
    pieces.push(part);
    start = match.index + 1;
  }
  check(pieces.length === statementCount, 'statement count mismatch');
  pieces[pieces.length - 1] += sql.slice(start);
  return pieces;
}

export function historicalStep(id, history) {
  const entry = manifest.find(item => item.id === id && item.executionClass === 'A');
  check(entry, 'not a historical migration');
  requireHistoryThrough(history, entry.requires);
  const inputs = new Map(manifest.map(item => [item.path, pinnedInput(item.id)]));
  const plan = inspectInputs(path => inputs.get(path), history.length)[entry.order - 1];
  let sql = inputs.get(entry.path).toString('utf8');
  if (plan.removedHistoricalUse) {
    const offset = { '002': 7, '003': 7, '004': 8 }[id];
    const lines = sql.split('\n');
    check(/^USE explore_india;\r?$/.test(lines[offset - 1]), 'unreviewed schema selector');
    lines[offset - 1] = lines[offset - 1].slice('USE explore_india;'.length);
    sql = lines.join('\n');
  }
  check(digest(sql) === plan.effectiveSha256, 'unexpected transformation');
  const statements = boundaries(sql);
  check(statements.length === entry.ddlCount && statements.join('') === sql, 'historical statement mismatch');
  return Object.freeze({ plan, statements: Object.freeze(statements) });
}
