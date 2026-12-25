import fs from 'node:fs';
import path from 'node:path';
import { MongoClient } from 'mongodb';

function readEnvValue(filePath, key) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  const text = fs.readFileSync(filePath, 'utf8');
  const line = text.split(/\r?\n/).find((entry) => entry.startsWith(`${key}=`));
  if (!line) return '';
  return line.slice(key.length + 1).trim().replace(/^['"]|['"]$/g, '');
}

const stores = [
  { id: 'store1920', file: path.resolve('.env.store1920') },
  { id: 'hamody', file: path.resolve('.env.hamody') },
];

for (const store of stores) {
  const uri = readEnvValue(store.file, 'MONGODB_URI');
  if (!uri) {
    console.log(`${store.id}: missing uri`);
    continue;
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 12000 });
  try {
    await client.connect();
    const db = client.db();
    const [orders, products] = await Promise.all([
      db.collection('orders').countDocuments({ deletedAt: null }),
      db.collection('products').countDocuments({}),
    ]);
    console.log(`${store.id}: ok orders=${orders} products=${products}`);
  } catch (error) {
    console.log(`${store.id}: fail ${error?.message || error}`);
  } finally {
    await client.close().catch(() => {});
  }
}
