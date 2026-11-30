/**
 * Cloudflare R2 S3-Compatible Client
 */
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '948fd75d8b84a5cf20559d6aa789d4dd';
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || '4a952eb1b22509358c27e7f8dbfc3d83';
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || '55b0fbbcbf8ce5bedd4a3e135c652404bf3277c619efa784da8982bd1d7792ef';
const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'kiosk-uploads';

export const s3 = new S3Client({
  region: 'auto',
  endpoint: `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  },
});

export function sanitizeUploadFilename(name: string, fallback = 'document'): string {
  const cleaned = (name || fallback)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');
  return cleaned || fallback;
}

export function isValidUploadFileKey(fileKey: unknown, requiredPrefix = 'uploads/'): fileKey is string {
  if (typeof fileKey !== 'string' || !fileKey.startsWith(requiredPrefix)) {
    return false;
  }
  if (fileKey.includes('\\') || fileKey.includes('\0')) {
    return false;
  }
  const segments = fileKey.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return false;
  }
  return true;
}

export async function uploadToR2(key: string, buffer: Buffer, contentType: string) {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    Body: buffer,
    ContentType: contentType,
  });
  return await s3.send(command);
}

export async function getDownloadUrl(key: string, expiresIn = 900) {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });
  return await getSignedUrl(s3, command, { expiresIn });
}

export async function getUploadPresignedUrl(key: string, contentType: string, expiresIn = 900) {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    ContentType: contentType,
  });
  return await getSignedUrl(s3, command, { expiresIn });
}

export async function getFileFromR2(key: string) {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });
  const res = await s3.send(command);
  return res.Body;
}

export async function getFileBufferFromR2(key: string): Promise<Buffer> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });
  const res = await s3.send(command);
  if (!res.Body) throw new Error(`Object not found: ${key}`);
  const bytes = await (res.Body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
  return Buffer.from(bytes);
}


export async function deleteFromR2(key: string) {
  const command = new DeleteObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });
  return await s3.send(command);
}

export async function purgeExpiredR2Files(maxAgeMinutes = 15) {
  const listCmd = new ListObjectsV2Command({
    Bucket: BUCKET_NAME,
  });
  const data = await s3.send(listCmd);
  const now = Date.now();
  const maxAgeMs = maxAgeMinutes * 60 * 1000;

  if (data.Contents && data.Contents.length > 0) {
    for (const item of data.Contents) {
      if (item.Key && item.LastModified) {
        const age = now - item.LastModified.getTime();
        if (age > maxAgeMs) {
          await deleteFromR2(item.Key);
        }
      }
    }
  }
}
