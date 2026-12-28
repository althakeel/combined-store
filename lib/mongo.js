import { MongoClient } from 'mongodb';
import { getMongoUri } from '@/lib/env';
import { STORES } from '@/lib/stores';

const clients = globalThis.__hamstoreMongoClients || (globalThis.__hamstoreMongoClients = {});

export async function getStoreDb(storeId) {
  const uri = getMongoUri(storeId);
  if (!uri) {
    throw new Error(`${STORES[storeId]?.name || storeId} database URI is not configured`);
  }

  if (!clients[storeId]) {
    const client = new MongoClient(uri, {
      maxPoolSize: 20,
      minPoolSize: 2,
      serverSelectionTimeoutMS: 12000,
    });
    clients[storeId] = client.connect().then(() => client);
  }

  const client = await clients[storeId];
  return client.db();
}

export async function pingStore(storeId) {
  try {
    const db = await getStoreDb(storeId);
    await db.command({ ping: 1 });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || 'Database connection failed' };
  }
}
