import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const sources = [
  {
    id: 'store1920',
    from: 'f:/store1920/Store1920_custom/.env',
    to: path.join(root, '.env.store1920'),
    prefix: 'STORE1920_',
    pathKey: 'STORE1920_ENV_PATH',
  },
  {
    id: 'hamody',
    from: 'i:/hamody/.env',
    to: path.join(root, '.env.hamody'),
    prefix: 'HAMODY_',
    pathKey: 'HAMODY_ENV_PATH',
  },
];

function parseEnv(text) {
  const entries = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = raw.indexOf('=');
    if (eq < 1) continue;
    const key = raw.slice(0, eq).trim();
    let value = raw.slice(eq + 1);
    const quote = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : '';
    if (quote && !value.endsWith(quote)) {
      const parts = [value];
      while (i + 1 < lines.length) {
        i += 1;
        parts.push(lines[i]);
        if (lines[i].endsWith(quote)) break;
      }
      value = parts.join('\n');
    }
    entries.push({ key, value });
  }
  return entries;
}

function countKeys(filePath) {
  if (!fs.existsSync(filePath)) return 0;
  return parseEnv(fs.readFileSync(filePath, 'utf8')).length;
}

const dashboardLines = [
  'DASHBOARD_PASSWORD=hamstore1920',
  'DASHBOARD_SESSION_SECRET=hamstore1920-local-session',
];

for (const source of sources) {
  if (!fs.existsSync(source.from)) {
    console.log(`${source.id}: missing source`);
    process.exitCode = 1;
    continue;
  }
  fs.copyFileSync(source.from, source.to);
  const keys = countKeys(source.to);
  console.log(`${source.id}: copied keys=${keys}`);
  dashboardLines.push(`${source.pathKey}=${source.to.replace(/\\/g, '\\\\')}`);
  dashboardLines.push('');
  dashboardLines.push(`# ${source.id} env copied from ${source.from}`);
  for (const entry of parseEnv(fs.readFileSync(source.to, 'utf8'))) {
    dashboardLines.push(`${source.prefix}${entry.key}=${entry.value}`);
  }
}

fs.writeFileSync(path.join(root, '.env.local'), `${dashboardLines.join('\n')}\n`, 'utf8');
console.log(`wrote .env.local keys=${parseEnv(fs.readFileSync(path.join(root, '.env.local'), 'utf8')).length}`);
