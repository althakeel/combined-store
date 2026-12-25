import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getStoreStorage } from '@/lib/env';
import { STORES } from '@/lib/stores';

const clients = {};

function clientFor(storeId) {
  if (!clients[storeId]) {
    const settings = getStoreStorage(storeId);
    if (!settings.accessKeyId || !settings.secretAccessKey || !settings.bucket) {
      throw new Error(`${STORES[storeId]?.name || storeId} image storage is not configured`);
    }
    clients[storeId] = new S3Client({
      region: settings.region,
      credentials: {
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
      },
    });
  }
  return clients[storeId];
}

function safeName(fileName = '') {
  const base = String(fileName || `file_${Date.now()}`).split(/[/\\]/).pop() || `file_${Date.now()}`;
  return base.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function displayUploadUrl(storeId, url) {
  let value = String(url || '').trim();
  if (!value) return '';
  if (storeId === 'hamody' && value.includes('hamody-uploads.s3')) {
    const key = value.split('.amazonaws.com/')[1];
    if (key) return `https://www.hamody.com/api/media/${key.split('?')[0]}`;
  }
  return value;
}

export async function uploadStoreFile(storeId, { buffer, fileName, contentType }) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  const settings = getStoreStorage(storeId);
  const key = `products/aplus-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName(fileName)}`;
  await clientFor(storeId).send(new PutObjectCommand({
    Bucket: settings.bucket,
    Key: key,
    Body: buffer,
    ContentType: contentType || 'application/octet-stream',
  }));
  const base = String(settings.publicUrl || `https://${settings.bucket}.s3.${settings.region}.amazonaws.com`).replace(/\/+$/, '');
  const url = `${base}/${key}`;
  return { url, displayUrl: displayUploadUrl(storeId, url), key };
}
