import { writable, get } from 'svelte/store';
import { supabase, isSupabaseConfigured } from '$lib/supabase.client';
import type { ScheduledPost, ScheduledPostChannel, ScheduledPostStatus } from '$lib/types';
import { toShortDateTimeKey } from '$lib/utils/format';
import {
  parseContentCalendarWorkbook,
  type CalendarImportRow,
} from '$lib/utils/content-calendar-import';

export const scheduledPostsStore = writable<ScheduledPost[]>([]);

const ALLOWED_CHANNELS = new Set<ScheduledPostChannel>(['instagram', 'facebook', 'tiktok']);

function mapRow(row: any): ScheduledPost {
  return {
    id: row.id,
    title: row.title || '',
    caption: row.caption || '',
    mediaUrl: row.media_url || '',
    mediaUrls: Array.isArray(row.media_urls)
      ? row.media_urls.filter((u: unknown): u is string => typeof u === 'string' && !!u)
      : row.media_url
        ? [row.media_url]
        : [],
    mediaType: row.media_type === 'video' ? 'video' : 'image',
    channels: Array.isArray(row.channels)
      ? row.channels.filter((c: string) => ALLOWED_CHANNELS.has(c as ScheduledPostChannel))
      : [],
    scheduledAt: row.scheduled_at,
    status: row.status,
    bufferPostIds: row.buffer_post_ids && typeof row.buffer_post_ids === 'object' ? row.buffer_post_ids : {},
    errorMessage: row.error_message || undefined,
    contentCode: row.content_code || undefined,
    category: row.category || undefined,
    hook: row.hook || undefined,
    contentFormat: row.content_format || undefined,
    cta: row.cta || undefined,
    designPrompt: row.design_prompt || undefined,
    styleGuide: row.style_guide || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sanitizeChannels(channels: ScheduledPostChannel[]): ScheduledPostChannel[] {
  const unique = [...new Set(channels.filter((c) => ALLOWED_CHANNELS.has(c)))];
  if (!unique.length) throw new Error('Pilih minimal satu channel (Instagram / Facebook / TikTok).');
  return unique;
}

function assertHttpsMedia(url: string) {
  if (!url) return;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('URL media tidak valid.');
  }
  if (parsed.protocol !== 'https:') throw new Error('Media harus HTTPS.');
}

export type ScheduledPostInput = {
  title: string;
  caption: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  channels: ScheduledPostChannel[];
  scheduledAt: string;
  status: ScheduledPostStatus;
  contentCode?: string;
  category?: string;
  hook?: string;
  contentFormat?: string;
  cta?: string;
  designPrompt?: string;
  styleGuide?: string;
  /** Carousel slides in order; [0] is the cover (= mediaUrl). */
  mediaUrls?: string[];
};

/** Max carousel slides (matches generate-content-image). */
export const MAX_CAROUSEL_SLIDES = 8;

function toInsertPayload(input: ScheduledPostInput) {
  const channels = sanitizeChannels(input.channels);
  if (!input.caption.trim() && !input.title.trim()) {
    throw new Error('Caption atau judul wajib diisi.');
  }
  if (!input.scheduledAt) throw new Error('Jadwal wajib diisi.');
  assertHttpsMedia(input.mediaUrl);

  return {
    title: input.title.trim().slice(0, 200),
    caption: input.caption.trim().slice(0, 2200),
    media_url: input.mediaUrl || null,
    // Persist the full carousel order; cover duplicates mediaUrl by design.
    media_urls:
      input.mediaUrls?.length
        ? input.mediaUrls.filter(Boolean).slice(0, MAX_CAROUSEL_SLIDES)
        : input.mediaUrl
          ? [input.mediaUrl]
          : [],
    media_type: input.mediaType,
    channels,
    scheduled_at: new Date(input.scheduledAt).toISOString(),
    status: input.status,
    content_code: input.contentCode?.trim() || null,
    category: input.category?.trim() || null,
    hook: input.hook?.trim() || null,
    content_format: input.contentFormat?.trim() || null,
    cta: input.cta?.trim() || null,
    design_prompt: input.designPrompt?.trim() || null,
    style_guide: input.styleGuide?.trim() || null,
  };
}

export async function loadScheduledPosts() {
  if (!isSupabaseConfigured() || !supabase) {
    scheduledPostsStore.set([]);
    return;
  }
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select('*')
    .order('scheduled_at', { ascending: true });
  if (error) {
    console.error('loadScheduledPosts', error);
    throw new Error(error.message);
  }
  scheduledPostsStore.set((data || []).map(mapRow));
}

export async function createScheduledPost(input: ScheduledPostInput): Promise<ScheduledPost> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');
  const payload = toInsertPayload(input);

  const { data, error } = await supabase
    .from('scheduled_posts')
    .insert(payload)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  const mapped = mapRow(data);
  scheduledPostsStore.update((list) =>
    [...list, mapped].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
  );
  return mapped;
}

export async function updateScheduledPost(id: string, input: ScheduledPostInput): Promise<void> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');
  const payload = toInsertPayload(input);

  const { error } = await supabase
    .from('scheduled_posts')
    .update({
      ...payload,
      error_message: input.status === 'queued' ? null : undefined,
    })
    .eq('id', id)
    .in('status', ['draft', 'queued', 'failed', 'sent_to_buffer']);
  if (error) throw new Error(error.message);
  await loadScheduledPosts();
}

export async function deleteScheduledPost(id: string): Promise<void> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');
  // Posts already queued in Buffer must be removed there first, otherwise
  // the local row disappears while Buffer still publishes it.
  let local: ScheduledPost | undefined;
  scheduledPostsStore.subscribe((list) => {
    local = list.find((p) => p.id === id);
  })();
  const hasBufferPosts =
    !!local &&
    local.status === 'sent_to_buffer' &&
    Object.keys(local.bufferPostIds || {}).length > 0;
  if (hasBufferPosts) {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) throw new Error('Sesi admin tidak ditemukan.');
    const base = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
    const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
    const res = await fetch(`${base}/functions/v1/sync-scheduled-posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anon,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ post_id: id, action: 'delete' }),
    });
    const text = await res.text();
    let body: any = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(text || `HTTP ${res.status}`);
    }
    if (!res.ok || body.error) {
      throw new Error(`Gagal hapus di Buffer (${body.error || `HTTP ${res.status}`}). Data lokal tidak dihapus.`);
    }
  }
  const { error } = await supabase
    .from('scheduled_posts')
    .delete()
    .eq('id', id)
    .in('status', ['draft', 'queued', 'failed', 'sent_to_buffer']);
  if (error) throw new Error(error.message);
  scheduledPostsStore.update((list) => list.filter((p) => p.id !== id));
}

export async function uploadContentMedia(file: File): Promise<{ publicUrl: string; mediaType: 'image' | 'video' }> {
  const { uploadAdminMedia } = await import('./media-upload');
  return uploadAdminMedia(file, 'content/uploads');
}

export async function previewContentCalendarImport(file: File): Promise<CalendarImportRow[]> {
  const buf = await file.arrayBuffer();
  return parseContentCalendarWorkbook(buf);
}

/**
 * Import Excel rows as drafts. Existing drafts with the same content_code are updated
 * (queued/sent posts with that code are skipped).
 */
export async function importContentCalendarRows(
  rows: CalendarImportRow[],
): Promise<{ created: number; updated: number; skipped: number }> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');

  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const row of rows) {
    const payload = toInsertPayload({
      title: row.title,
      caption: row.caption,
      mediaUrl: '',
      mediaType: 'image',
      channels: row.channels,
      scheduledAt: row.scheduledAt,
      status: 'draft',
      contentCode: row.contentCode,
      category: row.category,
      hook: row.hook,
      contentFormat: row.contentFormat,
      cta: row.cta,
      designPrompt: row.designPrompt,
      styleGuide: row.styleGuide,
    });

    if (row.contentCode) {
      const { data: existing } = await supabase
        .from('scheduled_posts')
        .select('id, status')
        .eq('content_code', row.contentCode)
        .maybeSingle();

      if (existing) {
        if (!['draft', 'queued', 'failed'].includes(existing.status)) {
          skipped += 1;
          continue;
        }
        const { media_url: _mediaUrl, media_type: _mediaType, ...rest } = payload;
        const { error } = await supabase
          .from('scheduled_posts')
          .update(rest)
          .eq('id', existing.id);
        if (error) throw new Error(`${row.contentCode}: ${error.message}`);
        updated += 1;
        continue;
      }
    }

    const { error } = await supabase.from('scheduled_posts').insert(payload);
    if (error) throw new Error(`${row.contentCode || row.title}: ${error.message}`);
    created += 1;
  }

  await loadScheduledPosts();
  return { created, updated, skipped };
}

export async function syncScheduledPosts(postId?: string): Promise<{ processed: number; results: any[] }> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Sesi admin tidak ditemukan.');

  const base = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  const res = await fetch(`${base}/functions/v1/sync-scheduled-posts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anon,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(postId ? { post_id: postId } : {}),
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
  await loadScheduledPosts();
  return { processed: json.processed || 0, results: json.results || [] };
}

export async function generateContentImage(
  postId: string,
): Promise<{ mediaUrl: string; mediaUrls: string[]; slidesTotal: number }> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Sesi admin tidak ditemukan.');

  const base = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  const res = await fetch(`${base}/functions/v1/generate-content-image`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anon,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ post_id: postId }),
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
  await loadScheduledPosts();
  const mediaUrls = Array.isArray(json.media_urls)
    ? json.media_urls.filter((u: unknown): u is string => typeof u === 'string')
    : json.media_url
      ? [json.media_url]
      : [];
  return {
    mediaUrl: json.media_url || mediaUrls[0] || '',
    mediaUrls,
    slidesTotal: Number(json.slides_total) || mediaUrls.length || 1,
  };
}

export function formatScheduleLabel(iso: string): string {
  return toShortDateTimeKey(iso);
}

/**
 * Push caption/schedule edits of a sent_to_buffer post to Buffer.
 * Media is untouched on purpose — Buffer keeps the existing assets.
 */
export async function syncBufferEdits(postId: string): Promise<{ updated: string[] }> {
  if (!isSupabaseConfigured() || !supabase) throw new Error('Supabase belum dikonfigurasi.');
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Sesi admin tidak ditemukan.');

  const base = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  const res = await fetch(`${base}/functions/v1/sync-scheduled-posts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anon,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ post_id: postId, action: 'update' }),
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
  return { updated: Array.isArray(json.updated) ? json.updated : [] };
}

export function failedScheduledCount(list = get(scheduledPostsStore)): number {
  return list.filter((p) => p.status === 'failed').length;
}

/**
 * Realtime: status berubah oleh cron sync (queued → sent_to_buffer → published/failed)
 * langsung tampil tanpa refresh. Mengembalikan fungsi unsubscribe.
 */
export function subscribeScheduledPosts(): () => void {
  if (!isSupabaseConfigured() || !supabase) return () => {};
  const channel = supabase
    .channel('scheduled_posts_changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'scheduled_posts' }, (payload: any) => {
      if (payload.eventType === 'DELETE') {
        scheduledPostsStore.update((list) => list.filter((p) => p.id !== payload.old?.id));
        return;
      }
      const mapped = mapRow(payload.new);
      scheduledPostsStore.update((list) => {
        const next = list.some((p) => p.id === mapped.id)
          ? list.map((p) => (p.id === mapped.id ? mapped : p))
          : [...list, mapped];
        return next.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
      });
    })
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}
