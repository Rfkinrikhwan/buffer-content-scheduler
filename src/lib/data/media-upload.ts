import { supabase, isSupabaseConfigured } from '$lib/supabase.client';

export type UploadFolder = 'content/uploads' | 'products';

/**
 * Upload a file to Cloudflare R2 via Edge Function `upload-content-media`.
 */
export async function uploadAdminMedia(
  file: File,
  folder: UploadFolder = 'content/uploads',
): Promise<{ publicUrl: string; mediaType: 'image' | 'video' }> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');

  const isVideo = file.type.startsWith('video/');
  const isImage = file.type.startsWith('image/');
  if (!isVideo && !isImage) throw new Error('File harus gambar atau video.');
  if (file.size > 20 * 1024 * 1024) throw new Error('Ukuran file maksimal 20 MB.');

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Sesi admin tidak ditemukan.');

  const base = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  const form = new FormData();
  form.append('file', file);
  form.append('folder', folder);

  const res = await fetch(`${base}/functions/v1/upload-content-media`, {
    method: 'POST',
    headers: {
      apikey: anon,
      Authorization: `Bearer ${token}`,
    },
    body: form,
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
  if (!json.publicUrl) throw new Error('Upload R2 tidak mengembalikan URL.');
  return {
    publicUrl: json.publicUrl,
    mediaType: json.mediaType === 'video' ? 'video' : 'image',
  };
}
