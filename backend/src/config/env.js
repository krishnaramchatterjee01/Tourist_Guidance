import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from backend root if it exists
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  PORT: parseInt(process.env.PORT, 10) || 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  DB_HOST: process.env.DB_HOST,
  DB_PORT: process.env.DB_PORT,
  DB_NAME: process.env.DB_NAME,
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000'
};

// Legacy scripts and the phase 3 test build raw mysql2 options from these keys.
// Fail before mysql2 can substitute defaults. They need separate approved profiles.
for (const key of ['DB_USER', 'DB_PASSWORD']) {
  Object.defineProperty(env, key, {
    get() { throw new Error('DB_POLICY: unscoped database credentials disabled'); }
  });
}

export default env;
