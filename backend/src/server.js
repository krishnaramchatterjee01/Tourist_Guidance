import app from './app.js';
import { env } from './config/env.js';
import { testConnection, closePool, getPublicPool, getCimsServicePool } from './config/db.js';
import { validateRuntimeConfiguration, isCimsPrivilegeAllowed, resolveOutboxOperationalConfig } from './config/runtimeConfig.js';
import readCache from './cache/readCache.js';
import imageScheduler from './services/images/imageScheduler.js';
import invalidationConsumer from './cache/invalidationConsumer.js';

if (!process.env.APP_ROLE) {
  process.env.APP_ROLE = 'public_api';
}
const runtimeConfig = validateRuntimeConfiguration({ defaultRole: 'public_api' });
const outboxConfig = resolveOutboxOperationalConfig({ strict: true });
readCache.setEnabled(runtimeConfig.readCacheEnabled);
const PORT = env.PORT || 5000;
const POLL_INTERVAL_MS = outboxConfig.pollIntervalMs;

const server = app.listen(PORT, async () => {
  console.log('====================================================');
  console.log(`Explore India REST API Server running on port ${PORT}`);
  console.log(`Role: ${runtimeConfig.role} | Env: ${env.NODE_ENV} | Cache: ${runtimeConfig.readCacheEnabled} | CSP: ${runtimeConfig.cspMode}`);
  console.log(`Health Check: http://localhost:${PORT}/api/health`);
  console.log(`Readiness:   http://localhost:${PORT}/api/ready`);
  console.log('====================================================');

  // Perform non-blocking DB connectivity check
  const dbCheck = await testConnection();
  if (dbCheck.connected) {
    console.log('[MySQL] Database connection pool verified successfully.');
    if (isCimsPrivilegeAllowed(runtimeConfig.role)) {
      imageScheduler.start(3600000, { poolGetter: getCimsServicePool });
    } else {
      console.log('[CIMS Scheduler] Not started in public_api runtime (least-privilege isolation active).');
    }
    if (process.env.DISABLE_CTDMS_INVALIDATION_POLLER !== 'true') {
      await invalidationConsumer.consumeAllPending(getPublicPool()).catch((err) => {
        console.warn('[CTDMS Invalidation Consumer] Startup consume error:', err.message);
      });
      invalidationConsumer.startPolling(POLL_INTERVAL_MS, { poolGetter: getPublicPool });
    }
  } else {
    console.warn(`[MySQL Warning] Database connection pending: ${dbCheck.error}`);
    console.warn('[MySQL Warning] Ensure MySQL is running on 3306 and .env credentials are valid.');
  }
});

// Graceful Shutdown Handling
function shutdown(signal) {
  console.log(`\nReceived ${signal}. Gracefully shutting down Express server...`);
  imageScheduler.stop();
  invalidationConsumer.stopPolling();
  server.close(async () => {
    console.log('HTTP server closed.');
    await closePool().catch(() => {});
    process.exit(0);
  });

  // Force close after 5 seconds if still pending
  setTimeout(() => {
    console.error('Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 5000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export default server;
