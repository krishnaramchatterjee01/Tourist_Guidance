import verifier from './imageVerifier.js';
import { resolveCimsSchedulerDisabled, resolveAppRole } from '../../config/runtimeConfig.js';
import { getCimsServicePool } from '../../config/db.js';

export class ImageScheduler {
  constructor() {
    this.startupTimeoutId = null;
    this.intervalId = null;
    this.isRunning = false;
  }

  /**
   * Start background verification scheduler ONLY when explicitly opted in and permitted by runtime role.
   */
  start(intervalMs = 3600000, { poolGetter = getCimsServicePool } = {}) {
    const role = resolveAppRole({ strict: false });
    if (resolveCimsSchedulerDisabled({ strict: false, role })) {
      console.log(`[CIMS Scheduler] Disabled by safe startup configuration (APP_ROLE=${role}).`);
      return false;
    }
    if (this.isRunning) return false;
    this.isRunning = true;

    const resolvePool = () => {
      try {
        return typeof poolGetter === 'function' ? poolGetter() : poolGetter;
      } catch (err) {
        console.warn('[CIMS Scheduler] Privileged CIMS pool unavailable:', err.message);
        return null;
      }
    };

    // Non-blocking startup check after 10 seconds
    this.startupTimeoutId = setTimeout(async () => {
      try {
        const cimsPool = resolvePool();
        if (!cimsPool) return;
        console.log('[CIMS Scheduler] Running non-blocking startup image verification...');
        await verifier.verifyBatch(5, { pool: cimsPool });
      } catch (err) {
        console.warn('[CIMS Scheduler] Startup verification skipped:', err.message);
      }
    }, 10000);
    if (typeof this.startupTimeoutId.unref === 'function') {
      this.startupTimeoutId.unref();
    }

    // Periodic check interval
    this.intervalId = setInterval(async () => {
      try {
        const cimsPool = resolvePool();
        if (!cimsPool) return;
        await verifier.verifyBatch(10, { pool: cimsPool });
      } catch (err) {
        console.warn('[CIMS Scheduler] Periodic verification error:', err.message);
      }
    }, intervalMs);
    if (typeof this.intervalId.unref === 'function') {
      this.intervalId.unref();
    }

    console.log(`[CIMS Scheduler] Background image verification scheduler initialized (APP_ROLE=${role}).`);
    return true;
  }

  /**
   * Stop background scheduler cleanly
   */
  stop() {
    if (this.startupTimeoutId) {
      clearTimeout(this.startupTimeoutId);
      this.startupTimeoutId = null;
    }
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    console.log('[CIMS Scheduler] Background image verification scheduler stopped.');
  }
}

export default new ImageScheduler();
