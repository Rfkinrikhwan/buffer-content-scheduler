/**
 * Upload content scheduler media (image/video) to Cloudflare R2.
 * Auth: admin JWT (role admin|staff)
 *
 * multipart/form-data: field "file"
 * Returns: { publicUrl, mediaType }
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { readR2Config, uploadObjectToR2 } from '../_shared/r2.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function bearer(req: Request): string {
  const h = req.headers.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || '';
}

function isAdminRole(user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> }) {
  const role = user.app_metadata?.role || user.user_metadata?.role;
  return role === 'admin' || role === 'staff';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      return json({ error: 'Supabase env belum lengkap.' }, 500);
    }

    const r2 = readR2Config();
    if ('error' in r2) return json({ error: r2.error }, 500);

    const token = bearer(req);
    if (!token) return json({ error: 'Unauthorized' }, 401);

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user || !isAdminRole(userData.user)) {
      return json({ error: 'Forbidden' }, 403);
    }

    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return json({ error: 'Field file (multipart) wajib.' }, 400);
    }

    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    if (!isVideo && !isImage) return json({ error: 'File harus gambar atau video.' }, 400);
    if (file.size > 20 * 1024 * 1024) return json({ error: 'Ukuran file maksimal 20 MB.' }, 400);

    const rawFolder = String(form.get('folder') || 'content/uploads').trim();
    const allowedFolders = new Set(['content/uploads', 'products']);
    const folder = allowedFolders.has(rawFolder) ? rawFolder : 'content/uploads';

    const ext = (file.name.split('.').pop() || (isVideo ? 'mp4' : 'jpg'))
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || (isVideo ? 'mp4' : 'jpg');
    const key = `${folder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const publicUrl = await uploadObjectToR2(r2, key, bytes, file.type || 'application/octet-stream');

    return json({
      publicUrl,
      mediaType: isVideo ? 'video' : 'image',
      key,
    });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
