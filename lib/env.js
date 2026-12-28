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

function firstEnv(keys) {
  for (const key of keys) {
    const direct = String(process.env[key] || '').trim();
    if (direct) return direct;
  }
  for (const filePath of [localEnvPath('store1920'), siblingEnvPath('store1920'), localEnvPath('hamody'), siblingEnvPath('hamody')]) {
    for (const key of keys) {
      const value = readEnvValue(filePath, key);
      if (value) return value;
    }
  }
  return '';
}

function storeEnv(storeId, key) {
  return String(process.env[`${storeId === 'hamody' ? 'HAMODY' : 'STORE1920'}_${key}`] || '').trim()
    || readEnvValue(localEnvPath(storeId), key)
    || readEnvValue(siblingEnvPath(storeId), key);
}

export function getStoreEnv(storeId, key) {
  const prefixed = String(process.env[`${storeId === 'hamody' ? 'HAMODY' : 'STORE1920'}_${key}`] || '').trim();
  if (prefixed) return prefixed;
  for (const filePath of [localEnvPath(storeId), siblingEnvPath(storeId)]) {
    if (!filePath || !fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter((entry) => entry.startsWith(`${key}=`));
    const line = lines[lines.length - 1];
    const value = line ? line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '') : '';
    if (value) return value;
  }
  return '';
}

export function getStoreRoot(storeId) {
  const sibling = process.env[storeId === 'hamody' ? 'HAMODY_ENV_PATH' : 'STORE1920_ENV_PATH'];
  const candidates = [
    sibling ? path.dirname(sibling) : '',
    storeId === 'hamody' ? path.resolve('..', 'HAMODY') : path.resolve('..', 'Store1920_custom'),
  ];
  return candidates.find((dir) => dir && path.resolve(dir) !== process.cwd() && fs.existsSync(path.join(dir, 'package.json'))) || '';
}

export function getStoreEnvCandidates(storeId, key) {
  const prefix = storeId === 'hamody' ? 'HAMODY' : 'STORE1920';
  const values = [String(process.env[`${prefix}_${key}`] || '').trim()];
  const root = getStoreRoot(storeId);
  const files = [localEnvPath(storeId), siblingEnvPath(storeId), ...(root ? [path.join(root, '.env.local'), path.join(root, '.env')] : [])];
  for (const filePath of files) {
    if (!filePath || !fs.existsSync(filePath)) continue;
    for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      if (line.startsWith(`${key}=`)) values.push(line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  return [...new Set(values.filter(Boolean))];
}

export function getStoreStorage(storeId) {
  return {
    region: storeEnv(storeId, 'AWS_REGION') || 'ap-south-1',
    bucket: storeEnv(storeId, 'AWS_S3_BUCKET'),
    publicUrl: storeEnv(storeId, 'AWS_S3_PUBLIC_URL') || storeEnv(storeId, 'NEXT_PUBLIC_AWS_S3_PUBLIC_URL'),
    accessKeyId: storeEnv(storeId, 'AWS_ACCESS_KEY_ID'),
    secretAccessKey: storeEnv(storeId, 'AWS_SECRET_ACCESS_KEY'),
  };
}

export function getAiSettings() {
  return {
    geminiKey: firstEnv(['GEMINI_API_KEY', 'STORE1920_GEMINI_API_KEY', 'HAMODY_GEMINI_API_KEY']),
    geminiModel: firstEnv(['GEMINI_PRODUCT_AUTOFILL_MODEL', 'GEMINI_MODEL']) || 'gemini-2.5-flash',
    openaiKey: firstEnv(['OPENAI_API_KEY', 'STORE1920_OPENAI_API_KEY', 'HAMODY_OPENAI_API_KEY']),
    openaiBase: firstEnv(['OPENAI_BASE_URL', 'STORE1920_OPENAI_BASE_URL', 'HAMODY_OPENAI_BASE_URL']) || 'https://api.openai.com/v1',
    openaiModel: firstEnv(['OPENAI_PRODUCT_AUTOFILL_MODEL', 'OPENAI_MODEL', 'STORE1920_OPENAI_PRODUCT_AUTOFILL_MODEL', 'HAMODY_OPENAI_PRODUCT_AUTOFILL_MODEL']) || 'gpt-4.1-mini',
  };
}
