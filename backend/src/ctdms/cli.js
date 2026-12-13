import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIsolatedPhase4Connection, assertAllowedTargetDatabaseName } from './dbSafety.js';
import { formatDryRunHumanReport, generateDryRunPlan } from './dryRunPlanner.js';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from './snapshotBackup.js';
import { applyApprovedPlan } from './transactionalApplier.js';

const __filename = fileURLToPath(import.meta.url);

export function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      args[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

/**
 * Offline CLI entry point for CTDMS dry-run planning and approved isolated-DB applies.
 * Default mode is zero-write --dry-run. Never accepts --yes or live explore_india targets.
 */
export async function runCtdmsCli(argv = process.argv.slice(2), deps = {}) {
  const args = parseCliArgs(argv);

  if (args.yes === true || args.y === true) {
    throw new Error('CTDMS_POLICY_BLOCKED: Generic --yes bypass is prohibited. Use explicit --plan and --approval-hash.');
  }

  const manifestPath = args.manifest;
  const targetDb = assertAllowedTargetDatabaseName(args.database);
  const isApply = args.apply === true;

  const conn = deps.conn || await createIsolatedPhase4Connection({ database: targetDb });
  const shouldCloseConn = !deps.conn;

  try {
    if (!isApply) {
      const plan = await generateDryRunPlan(conn, {
        manifestPath,
        targetDatabase: targetDb,
        approvedRoots: deps.approvedRoots
      });
      const outDir = args['out-dir'] || DEFAULT_ARTIFACT_DIR;
      const planFile = args['plan-out'] || path.join(outDir, `${plan.districtSlug}-${plan.planHash.slice(0, 12)}-plan.json`);
      writeJsonAtomic(planFile, plan);

      return {
        mode: 'DRY_RUN',
        planFilePath: planFile,
        planHash: plan.planHash,
        humanReport: formatDryRunHumanReport(plan),
        plan
      };
    }

    // Apply mode strictly requires all explicit flags
    if (args['confirm-approval'] !== true) {
      throw new Error('CTDMS_APPROVAL_REQUIRED: --apply requires explicit --confirm-approval.');
    }
    if (!args.plan || typeof args.plan !== 'string') {
      throw new Error('CTDMS_APPROVAL_REQUIRED: --apply requires --plan <approved-plan-json>.');
    }
    if (!args['approval-hash'] || typeof args['approval-hash'] !== 'string') {
      throw new Error('CTDMS_APPROVAL_REQUIRED: --apply requires --approval-hash <exact-plan-hash>.');
    }

    const res = await applyApprovedPlan(conn, {
      manifestPath,
      planFilePath: args.plan,
      approvalHash: args['approval-hash'],
      confirmApproval: true,
      targetDatabase: targetDb,
      approvedRoots: deps.approvedRoots,
      artifactDir: args['out-dir'] || DEFAULT_ARTIFACT_DIR,
      backupFilePath: args.backup || null,
      backupSha256: args['backup-sha256'] || null
    });

    return {
      mode: 'APPLIED',
      ...res
    };
  } finally {
    if (shouldCloseConn) {
      await conn.end();
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCtdmsCli(process.argv.slice(2))
    .then((output) => {
      if (output.humanReport) {
        console.log(output.humanReport);
        console.log(`Plan Artifact   : ${output.planFilePath}`);
      } else {
        console.log(JSON.stringify(output, null, 2));
      }
    })
    .catch((err) => {
      console.error(err.message || err);
      process.exit(1);
    });
}

export default {
  parseCliArgs,
  runCtdmsCli
};
