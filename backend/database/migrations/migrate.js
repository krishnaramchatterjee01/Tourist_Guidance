import fs from 'node:fs';
import path from 'node:path';
import { inspectInputs, previewTarget, validateInventory, validateRequest } from './controlled/migrationPolicy.js';

const migrationsDir = import.meta.dirname;
const controlledDir = path.join(migrationsDir, 'controlled');

function verifyPath(io, file, directory = false) {
  const stat = io.lstatSync(file, { bigint: true });
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) ||
      io.realpathSync.native(file) !== file) {
    throw new Error('MIGRATION_POLICY: redirected or non-regular input');
  }
  return stat;
}

function readPinnedFile(io, relative) {
  const file = path.join(migrationsDir, relative);
  const expected = verifyPath(io, file);
  const fd = io.openSync(file, 'r');
  try {
    const actual = io.fstatSync(fd, { bigint: true });
    if (!actual.isFile() || actual.nlink !== 1n || actual.dev !== expected.dev || actual.ino !== expected.ino) {
      throw new Error('MIGRATION_POLICY: input changed while opening');
    }
    return io.readFileSync(fd);
  } finally {
    io.closeSync(fd);
  }
}

// Planning only. No driver, environment loader, executable SQL or connection factory.
// A future executor needs separate authorization and independent server identity checks.
export function runMigrations(request, io = fs) {
  const installedCount = validateRequest(request);
  verifyPath(io, migrationsDir, true);
  verifyPath(io, controlledDir, true);
  validateInventory(io.readdirSync(migrationsDir), false);
  validateInventory(io.readdirSync(controlledDir), true);
  const steps = inspectInputs(relative => readPinnedFile(io, relative), installedCount);
  return Object.freeze({
    mode: 'inspect', executionAuthorized: false, executionClass: 'A', target: previewTarget,
    historySource: 'supplied offline', installedCount, steps
  });
}

// The CLI previews a fresh baseline. It never reads actual installation history.
export function inspectCommand(args) {
  if (args.length !== 5 || args[0] !== '--inspect' || args[3] !== String(previewTarget.port)) {
    throw new Error('MIGRATION_POLICY: expected --inspect A <host> <port> <database>. Execution is disabled.');
  }
  const [, executionClass, host, port, database] = args;
  return runMigrations({ mode: 'inspect', executionClass, target: { host, port: Number(port), database }, history: [] });
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(inspectCommand(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(error.message?.startsWith('MIGRATION_POLICY:') ? error.message : 'Migration inspection failed.');
    process.exitCode = 1;
  }
}
