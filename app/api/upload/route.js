import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { uploadStoreFile } from '@/lib/storeUpload';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 50 * 1024 * 1024;

function allowed(file) {
  const type = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  if (type.startsWith('image/') || type.startsWith('video/') || type === 'application/pdf') return true;
  return /\.(png|jpe?g|webp|gif|mp4|webm|mov|pdf)$/i.test(name);
}

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  try {
    const form = await request.formData();
    const storeId = String(form.get('storeId') || '');
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: 'Choose a file to upload' }, { status: 400 });
    }
    if (!allowed(file)) {
      return NextResponse.json({ error: 'Upload an image, video, or PDF' }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: 'File is larger than 50MB' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadStoreFile(storeId, {
      buffer,
      fileName: file.name,
      contentType: file.type || 'application/octet-stream',
    });
    return NextResponse.json(uploaded);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not upload file' }, { status: 400 });
  }
}
