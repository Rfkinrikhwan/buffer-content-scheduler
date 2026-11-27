/**
 * Cloudflare R2 (S3-compatible) upload helper for Edge Functions.
 *
 * Secrets:
 *   R2_ACCOUNT_ID          — from https://<id>.r2.cloudflarestorage.com/...
 *   R2_BUCKET              — e.g. my-bucket
 *   R2_ACCESS_KEY_ID
 *   R2_SECRET_ACCESS_KEY
 *   R2_PUBLIC_BASE_URL     — public HTTPS base (r2.dev or custom domain), NO trailing slash
 *                            NOT the *.r2.cloudflarestorage.com API endpoint
 */

import { AwsClient } from 'https://esm.sh/aws4fetch@1.0.20';

export type R2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
};

export function readR2Config(): R2Config | { error: string } {
  const accountId = (Deno.env.get('R2_ACCOUNT_ID') || '').trim();
  const bucket = (Deno.env.get('R2_BUCKET') || '').trim();
  const accessKeyId = (Deno.env.get('R2_ACCESS_KEY_ID') || '').trim();
  const secretAccessKey = (Deno.env.get('R2_SECRET_ACCESS_KEY') || '').trim();
  const publicBaseUrl = (Deno.env.get('R2_PUBLIC_BASE_URL') || '').trim().replace(/\/$/, '');

  if (!accountId || !bucket) {
    return { error: 'R2_ACCOUNT_ID / R2_BUCKET belum di-set.' };
  }
  if (!accessKeyId || !secretAccessKey) {
    return { error: 'R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY belum di-set.' };
  }
  if (!publicBaseUrl) {
    return {
      error:
        'R2_PUBLIC_BASE_URL wajib. Pakai URL publik bucket (r2.dev / custom domain), bukan endpoint API *.r2.cloudflarestorage.com.',
    };
  }
  try {
    const u = new URL(publicBaseUrl);
    if (u.protocol !== 'https:') return { error: 'R2_PUBLIC_BASE_URL harus HTTPS.' };
    if (u.hostname.endsWith('.r2.cloudflarestorage.com')) {
      return {
        error:
          'R2_PUBLIC_BASE_URL tidak boleh endpoint API cloudflarestorage.com. Aktifkan Public Access (r2.dev) atau custom domain di bucket R2.',
      };
    }
  } catch {
    return { error: 'R2_PUBLIC_BASE_URL tidak valid.' };
  }

  return { accountId, bucket, accessKeyId, secretAccessKey, publicBaseUrl };
}

export function r2PublicHost(config: R2Config): string {
  return new URL(config.publicBaseUrl).hostname.toLowerCase();
}

/** Upload object; returns permanent public HTTPS URL. */
export async function uploadObjectToR2(
  config: R2Config,
  key: string,
  body: Uint8Array | ArrayBuffer,
  contentType: string,
): Promise<string> {
  const cleanKey = key.replace(/^\/+/, '');
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: 'auto',
  });

  const endpoint =
    `https://${config.accountId}.r2.cloudflarestorage.com/` +
    `${encodeURIComponent(config.bucket)}/${cleanKey.split('/').map(encodeURIComponent).join('/')}`;

  const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
  const res = await client.fetch(endpoint, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    body: bytes,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`R2 upload gagal (${res.status}): ${text.slice(0, 300) || res.statusText}`);
  }

  return `${config.publicBaseUrl}/${cleanKey}`;
}
