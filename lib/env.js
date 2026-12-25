import fs from 'node:fs';
import path from 'node:path';

function readEnvValue(filePath, key) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  const text = fs.readFileSync(filePath, 'utf8');
  const line = text.split(/\r?\n/).find((entry) => entry.startsWith(`${key}=`));
  if (!line) return '';
  return line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '');
}

function localEnvPath(storeId) {
  return storeId === 'store1920'
    ? path.resolve('.env.store1920')
    : path.resolve('.env.hamody');
}

function siblingEnvPath(storeId) {
  if (storeId === 'store1920') {
    return process.env.STORE1920_ENV_PATH || localEnvPath(storeId);
  }
  return process.env.HAMODY_ENV_PATH || localEnvPath(storeId);
}

export function getMongoUri(storeId) {
  const direct = storeId === 'store1920'
    ? process.env.STORE1920_MONGODB_URI
    : process.env.HAMODY_MONGODB_URI;
  if (direct && String(direct).trim()) return String(direct).trim();
  return readEnvValue(localEnvPath(storeId), 'MONGODB_URI')
    || readEnvValue(siblingEnvPath(storeId), 'MONGODB_URI');
}

export function getDashboardPassword() {
  return String(process.env.DASHBOARD_PASSWORD || 'hamstore1920').trim();
}

export function getSessionSecret() {
  return String(process.env.DASHBOARD_SESSION_SECRET || 'hamstore1920-local-session').trim();
}
