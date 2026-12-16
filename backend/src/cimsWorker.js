import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { validateRuntimeConfiguration, validateFrontendUrl, resolveCimsBackgroundRecoveryDisabled, resolveOutboxOperationalConfig } from './config/runtimeConfig.js';
import { getCimsPool, testCimsConnection, closePool } from './config/db.js';
import { flushPendingOutbox, hasOutboxTable } from './cache/invalidationOutbox.js';
import { securityHeadersMiddleware } from './middleware/securityHeaders.js';
import { requestLogger } from './middleware/requestLogger.js';
import { apiLimiter, adminLoginLimiter } from './middleware/rateLimiter.js';
import { setNoStoreHeaders, defaultApiNoStoreHeaders } from './middleware/cacheHeaders.js';
import readCache from './cache/readCache.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import {
  requireAdminAuth,
  getAdminAuthStatus,
  loginAdminSession,
  logoutAdminSession
} from './middleware/adminAuth.js';
import imageController from './controllers/imageController.js';
import imageScheduler from './services/images/imageScheduler.js';

/**
 * Dedicated CIMS Admin API & Verification Worker entrypoint (BLK-03).
 * Requires explicit CIMS_DB_USER, CIMS_DB_PASSWORD, CIMS_DB_NAME, and CIMS_ADMIN_KEY;
 * never falls back silently to public API runtime credentials.
 */
export function createCimsWorkerApp() {
  const cimsOrigin = process.env.CIMS_FRONTEND_URL || process.env.FRONTEND_URL || env.FRONTEND_URL;
  const validatedPrimary = validateFrontendUrl(cimsOrigin, 'CIMS_FRONTEND_URL/FRONTEND_URL');
  const validatedPublic = process.env.FRONTEND_URL
    ? validateFrontendUrl(process.env.FRONTEND_URL, 'FRONTEND_URL')
    : null;
  const allowedOrigins = Array.from(new Set([
    validatedPrimary,
    ...(validatedPublic ? [validatedPublic] : []),
    'http://localhost:3000',
    'http://127.0.0.1:3000'
  ]));

  const workerApp = express();
  workerApp.disable('etag');
  workerApp.use(securityHeadersMiddleware);
  workerApp.use('/api', defaultApiNoStoreHeaders);
  workerApp.use(cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      const err = new Error('Cross-Origin Request Blocked by CORS policy');
      err.statusCode = 403;
      return cb(err);
    },
    credentials: true,
    methods: ['GET', 'POST', 'HEAD', 'OPTIONS']
  }));
  workerApp.use(express.json({ limit: '1mb' }));
  workerApp.use(express.urlencoded({ extended: true, limit: '1mb' }));
  workerApp.use(requestLogger);
  workerApp.use('/api', apiLimiter);

  workerApp.get('/api/health', setNoStoreHeaders, (req, res) => {
    res.json({
      success: true,
      role: 'cims_worker',
      status: 'UP',
      timestamp: new Date().toISOString()
    });
  });

  workerApp.get('/api/ready', setNoStoreHeaders, async (req, res) => {
    const check = await testCimsConnection();
    if (check.connected) {
      return res.json({
        success: true,
        role: 'cims_worker',
        status: 'READY',
        database: 'CONNECTED',
        timestamp: new Date().toISOString()
      });
    }
    return res.status(503).json({
      success: false,
      role: 'cims_worker',
      status: 'NOT_READY',
      database: 'UNAVAILABLE',
      error: check.error,
      timestamp: new Date().toISOString()
    });
  });

  workerApp.use('/api/admin', setNoStoreHeaders);
  workerApp.get('/api/admin/auth/status', getAdminAuthStatus);
  workerApp.post('/api/admin/auth/login', adminLoginLimiter, loginAdminSession);
  workerApp.post('/api/admin/auth/logout', logoutAdminSession);

  workerApp.use('/api/admin/images', requireAdminAuth);
  workerApp.get('/api/admin/images/overview', imageController.getDashboardOverview);
  workerApp.get('/api/admin/images/filters', imageController.getAdminFilterOptions);
  workerApp.get('/api/admin/images', imageController.getAdminImagesList);
  workerApp.post('/api/admin/images/:id/verify', imageController.triggerManualVerify);
  workerApp.post('/api/admin/images/collect-wb', imageController.triggerCollectPilot);

  workerApp.use('/api/*', notFoundHandler);
  workerApp.use(errorHandler);
  return workerApp;
}

const isDirectExecution = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectExecution) {
  process.env.APP_ROLE = 'cims_worker';
  const cfg = validateRuntimeConfiguration({ defaultRole: 'cims_worker' });
  readCache.setEnabled(cfg.readCacheEnabled);
  const cimsPort = parseInt(process.env.CIMS_PORT || '5001', 10) || 5001;
  const workerApp = createCimsWorkerApp();

  const workerServer = workerApp.listen(cimsPort, async () => {
    console.log('====================================================');
    console.log(`Explore India CIMS Worker/Admin Server on port ${cimsPort}`);
    console.log(`Role: ${cfg.role} | Env: ${env.NODE_ENV} | CSP: ${cfg.cspMode}`);
    console.log('====================================================');

    const dbCheck = await testCimsConnection();
    if (dbCheck.connected) {
      console.log('[CIMS MySQL] Dedicated privileged CIMS pool verified.');
      try {
        const flushRes = await recoverPendingOutboxOnWorkerStart();
        if (flushRes.outboxAvailable && flushRes.scannedCount > 0) {
          console.log(`[CIMS Outbox Recovery] Scanned=${flushRes.scannedCount}, Published=${flushRes.publishedCount}`);
        }
      } catch (err) {
        console.warn('[CIMS Outbox Recovery] Startup flush warning:', err.message);
      }
      const outboxCfg = resolveOutboxOperationalConfig({ strict: true });
      imageScheduler.start(3600000, { poolGetter: () => getCimsPool({ requireExplicit: true }) });
      startOutboxRecoveryPoller(
        outboxCfg.outboxRecoveryIntervalMs,
        { poolGetter: () => getCimsPool({ requireExplicit: true }) }
      );
    } else {
      console.warn(`[CIMS MySQL Warning] Database connectivity error: ${dbCheck.error}`);
    }
  });

  const shutdown = (signal) => {
    console.log(`\nReceived ${signal}. Gracefully shutting down CIMS worker...`);
    imageScheduler.stop();
    workerServer.close(async () => {
      await stopOutboxRecoveryPoller({ waitForInFlight: true });
      await closePool().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export async function recoverPendingOutboxOnWorkerStart({
  pool = null,
  targetDatabase = null,
  handoffDir = process.env.CTDMS_INVALIDATION_DIR || undefined,
  ignoreRetrySchedule = false
} = {}) {
  const activePool = pool || getCimsPool({ requireExplicit: true });
  if (!activePool || !(await hasOutboxTable(activePool))) {
    return { outboxAvailable: false, scannedCount: 0, publishedCount: 0 };
  }
  let resolvedDb = targetDatabase;
  if (!resolvedDb) {
    const [rows] = await activePool.query('SELECT DATABASE() AS db');
    resolvedDb = rows?.[0]?.db || process.env.CIMS_DB_NAME || process.env.DB_NAME || null;
  }
  const flushRes = await flushPendingOutbox(activePool, {
    targetDatabase: resolvedDb,
    ...(handoffDir ? { handoffDir } : {}),
    ignoreRetrySchedule
  });
  return { outboxAvailable: true, targetDatabase: resolvedDb, ...flushRes };
}

let outboxRecoveryTimer = null;
let outboxRecoveryInFlight = null;
let outboxRecoveryStopping = false;

/**
 * Starts bounded periodic due-retry recovery strictly when background recovery is explicitly enabled.
 * Prevents overlapping ticks and coordinates clean shutdown with any in-flight recovery pass.
 */
export function startOutboxRecoveryPoller(
  intervalMs = 15000,
  {
    poolGetter = () => getCimsPool({ requireExplicit: true }),
    handoffDir = process.env.CTDMS_INVALIDATION_DIR || undefined,
    runner = recoverPendingOutboxOnWorkerStart
  } = {}
) {
  if (resolveCimsBackgroundRecoveryDisabled({ strict: false, role: 'cims_worker' })) {
    return false;
  }
  if (outboxRecoveryTimer) return false;
  outboxRecoveryStopping = false;
  const safeMs = Math.max(parseInt(intervalMs, 10) || 15000, 50);

  outboxRecoveryTimer = setInterval(() => {
    if (outboxRecoveryStopping || outboxRecoveryInFlight) {
      return;
    }
    outboxRecoveryInFlight = (async () => {
      try {
        const pool = typeof poolGetter === 'function' ? poolGetter() : poolGetter;
        if (!pool) return;
        await runner({ pool, handoffDir });
      } catch (err) {
        console.warn('[CIMS Outbox Recovery] Periodic flush warning:', err.message);
      } finally {
        outboxRecoveryInFlight = null;
      }
    })();
  }, safeMs);

  if (typeof outboxRecoveryTimer.unref === 'function') {
    outboxRecoveryTimer.unref();
  }
  return true;
}

export async function stopOutboxRecoveryPoller({ waitForInFlight = true } = {}) {
  outboxRecoveryStopping = true;
  if (outboxRecoveryTimer) {
    clearInterval(outboxRecoveryTimer);
    outboxRecoveryTimer = null;
  }
  if (waitForInFlight && outboxRecoveryInFlight) {
    await outboxRecoveryInFlight.catch(() => {});
  }
}

export function isOutboxRecoveryPollerRunning() {
  return Boolean(outboxRecoveryTimer);
}

export default { createCimsWorkerApp, recoverPendingOutboxOnWorkerStart };
