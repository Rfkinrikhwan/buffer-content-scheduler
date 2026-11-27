/**
 * Sync queued scheduled_posts → Buffer GraphQL createPost (customScheduled).
 *
 * Auth (one of):
 *   Authorization: Bearer <CRON_SECRET>
 *   x-cron-secret: <CRON_SECRET>
 *   Authorization: Bearer <admin JWT>  (manual retry from Admin UI)
 *
 * Secrets:
 *   BUFFER_API_KEY, BUFFER_CHANNEL_ID_INSTAGRAM, BUFFER_CHANNEL_ID_FACEBOOK
 *   CRON_SECRET
 *   (optional) BUFFER_API_URL, MEDIA_URL_ALLOWLIST (comma hosts)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  createScheduledBufferPost,
  editBufferPost,
  deleteBufferPost,
  fetchBufferPostStatus,
  type BufferChannel,
} from '../_shared/buffer.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') || '';
const SYNC_WINDOW_HOURS = Number(Deno.env.get('BUFFER_SYNC_WINDOW_HOURS') || 48);
const MAX_BATCH = Math.min(Number(Deno.env.get('BUFFER_SYNC_BATCH') || 20), 50);
const MEDIA_ALLOWLIST = (Deno.env.get('MEDIA_URL_ALLOWLIST') || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const R2_PUBLIC_BASE_URL = (Deno.env.get('R2_PUBLIC_BASE_URL') || '').trim().replace(/\/$/, '');

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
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

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

function isAdminRole(user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> }) {
  const role = user.app_metadata?.role || user.user_metadata?.role;
  return role === 'admin' || role === 'staff';
}

function defaultAllowedHosts(): string[] {
  const hosts: string[] = [];
  if (R2_PUBLIC_BASE_URL) {
    try {
      hosts.push(new URL(R2_PUBLIC_BASE_URL).hostname.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  return hosts;
}

function mediaUrlAllowed(url: string | null | undefined): boolean {
  if (!url) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;

  const host = parsed.hostname.toLowerCase();
  const allow = [...MEDIA_ALLOWLIST, ...defaultAllowedHosts()];
  if (allow.length) {
    if (allow.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  }

  // Legacy Supabase storage (older drafts)
  if (
    host.endsWith('.supabase.co') &&
    parsed.pathname.includes('/storage/v1/object/public/content-media/')
  ) {
    return true;
  }

  // Cloudflare R2 public bucket host
  if (host.endsWith('.r2.dev')) return true;

  return false;
}

async function authorize(req: Request): Promise<{ ok: true; mode: 'cron' | 'admin' } | { ok: false; status: number; error: string }> {
  const token = bearer(req);
  const cronHeader = req.headers.get('x-cron-secret') || '';

  if (CRON_SECRET) {
    if (token && timingSafeEqual(token, CRON_SECRET)) return { ok: true, mode: 'cron' };
    if (cronHeader && timingSafeEqual(cronHeader, CRON_SECRET)) return { ok: true, mode: 'cron' };
  }

  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user || !isAdminRole(data.user)) {
    return { ok: false, status: 403, error: 'Forbidden' };
  }
  return { ok: true, mode: 'admin' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    if (!SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_URL) {
      return json({ error: 'Supabase service role belum tersedia.' }, 500);
    }
    if (!CRON_SECRET) {
      return json({ error: 'CRON_SECRET belum di-set. Sync ditolak demi keamanan.' }, 500);
    }

    const auth = await authorize(req);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    let body: { post_id?: string; action?: string } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Update path: push caption/schedule edits to already-queued Buffer posts.
    // Assets are intentionally untouched (Buffer edits keep existing media).
    if (body.action === 'update' && body.post_id) {
      const { data: post, error: postErr } = await supabase
        .from('scheduled_posts')
        .select('*')
        .eq('id', body.post_id)
        .eq('status', 'sent_to_buffer')
        .maybeSingle();
      if (postErr) throw postErr;
      if (!post) return json({ error: 'Post tidak ditemukan atau belum masuk Buffer.' }, 404);

      const bufferIds: Record<string, string> =
        (post.buffer_post_ids && typeof post.buffer_post_ids === 'object'
          ? post.buffer_post_ids
          : {}) as Record<string, string>;
      const channels = (post.channels || []) as BufferChannel[];
      const channelErrors: string[] = [];
      const updated: string[] = [];
      for (const channel of channels) {
        const bufferPostId = bufferIds[channel];
        if (!bufferPostId) {
          channelErrors.push(`${channel}: belum ada id Buffer, sync ulang sebagai antrian baru.`);
          continue;
        }
        try {
          await editBufferPost({
            channel,
            bufferPostId,
            text: post.caption || post.title || '',
            dueAt: new Date(post.scheduled_at).toISOString(),
            mediaUrl: post.media_url,
            mediaUrls: Array.isArray(post.media_urls) ? post.media_urls : [],
            mediaType: post.media_type === 'video' ? 'video' : 'image',
          });
          updated.push(channel);
        } catch (err) {
          channelErrors.push(`${channel}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (channelErrors.length) {
        return json({ success: false, updated, error: channelErrors.join(' | ') }, 502);
      }
      return json({ success: true, updated });
    }

    // Delete path: remove queued Buffer posts before the local row is deleted.
    // Published posts cannot be removed via API — those must be deleted in
    // the Buffer dashboard (the client never sends them here).
    if (body.action === 'delete' && body.post_id) {
      const { data: post, error: postErr } = await supabase
        .from('scheduled_posts')
        .select('*')
        .eq('id', body.post_id)
        .maybeSingle();
      if (postErr) throw postErr;
      if (!post) return json({ error: 'Post tidak ditemukan.' }, 404);
      if (post.status === 'published') {
        return json({ error: 'Sudah terbit — hapus manual di dashboard Buffer.' }, 400);
      }

      const bufferIds: Record<string, string> =
        (post.buffer_post_ids && typeof post.buffer_post_ids === 'object'
          ? post.buffer_post_ids
          : {}) as Record<string, string>;
      const channels = (post.channels || []) as BufferChannel[];
      const channelErrors: string[] = [];
      const deleted: string[] = [];
      for (const channel of channels) {
        const bufferPostId = bufferIds[channel];
        if (!bufferPostId) continue;
        try {
          await deleteBufferPost(bufferPostId);
          deleted.push(channel);
        } catch (err) {
          channelErrors.push(`${channel}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (channelErrors.length) {
        return json({ success: false, deleted, error: channelErrors.join(' | ') }, 502);
      }
      return json({ success: true, deleted });
    }

    const now = new Date();
    const windowEnd = new Date(now.getTime() + SYNC_WINDOW_HOURS * 60 * 60 * 1000);

    let query = supabase
      .from('scheduled_posts')
      .select('*')
      .eq('status', 'queued')
      .lte('scheduled_at', windowEnd.toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(MAX_BATCH);

    if (body.post_id) {
      query = supabase
        .from('scheduled_posts')
        .select('*')
        .eq('id', body.post_id)
        .in('status', ['queued', 'failed'])
        .limit(1);
    }

    const { data: posts, error } = await query;
    if (error) throw error;

    const results: Array<Record<string, unknown>> = [];

    for (const post of posts || []) {
      if (!mediaUrlAllowed(post.media_url)) {
        await supabase
          .from('scheduled_posts')
          .update({
            status: 'failed',
            error_message: 'media_url tidak diizinkan (harus HTTPS publik R2 / content-media).',
          })
          .eq('id', post.id)
          .eq('status', post.status);
        results.push({ id: post.id, ok: false, error: 'media_url rejected' });
        continue;
      }

      const channels = (post.channels || []) as BufferChannel[];
      const bufferIds: Record<string, string> = { ...(post.buffer_post_ids || {}) };
      const channelErrors: string[] = [];

      for (const channel of channels) {
        if (bufferIds[channel]) continue; // already pushed for this channel
        try {
          const mediaUrls = Array.isArray(post.media_urls)
            ? post.media_urls.filter((u: unknown): u is string => typeof u === 'string' && !!u)
            : [];
          const created = await createScheduledBufferPost({
            channel,
            caption: post.caption || post.title || '',
            mediaUrl: post.media_url,
            mediaUrls,
            mediaType: post.media_type === 'video' ? 'video' : 'image',
            scheduledAt: new Date(post.scheduled_at).toISOString(),
          });
          bufferIds[channel] = created.id;
        } catch (err) {
          channelErrors.push(`${channel}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (channelErrors.length) {
        await supabase
          .from('scheduled_posts')
          .update({
            status: 'failed',
            buffer_post_ids: bufferIds,
            error_message: channelErrors.join(' | ').slice(0, 1000),
          })
          .eq('id', post.id);
        results.push({ id: post.id, ok: false, error: channelErrors.join(' | ') });
        continue;
      }

      await supabase
        .from('scheduled_posts')
        .update({
          status: 'sent_to_buffer',
          buffer_post_ids: bufferIds,
          error_message: null,
        })
        .eq('id', post.id)
        .eq('status', post.status);

      results.push({ id: post.id, ok: true, buffer_post_ids: bufferIds });
    }

    // Published detection: ask Buffer about sent_to_buffer rows whose schedule
    // has passed. All known channel posts 'sent' => mark published locally.
    // Transport failures skip quietly (next cron retries); a retrieved
    // 'error' status marks the row failed so it surfaces in the UI.
    const { data: sentRows } = await supabase
      .from('scheduled_posts')
      .select('id, channels, buffer_post_ids, scheduled_at')
      .eq('status', 'sent_to_buffer')
      .lte('scheduled_at', now.toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(20);

    let publishedCount = 0;
    for (const row of sentRows || []) {
      const bufferIds: Record<string, string> =
        (row.buffer_post_ids && typeof row.buffer_post_ids === 'object'
          ? row.buffer_post_ids
          : {}) as Record<string, string>;
      const channels = (row.channels || []) as BufferChannel[];
      const ids = channels.map((c) => bufferIds[c]).filter(Boolean) as string[];
      if (!ids.length) continue;
      try {
        const states = await Promise.all(ids.map((bid) => fetchBufferPostStatus(bid)));
        if (states.some((s) => s.status === 'error')) {
          await supabase
            .from('scheduled_posts')
            .update({
              status: 'failed',
              error_message: 'Buffer melaporkan postingan gagal tayang.',
            })
            .eq('id', row.id)
            .eq('status', 'sent_to_buffer');
          continue;
        }
        if (states.every((s) => s.status === 'sent')) {
          await supabase
            .from('scheduled_posts')
            .update({ status: 'published', error_message: null })
            .eq('id', row.id)
            .eq('status', 'sent_to_buffer');
          publishedCount += 1;
        }
      } catch {
        /* offline/transient — leave for the next run */
      }
    }

    return json({
      success: true,
      mode: auth.mode,
      processed: results.length,
      results,
      published: publishedCount,
    });
  } catch (error) {
    console.error('sync-scheduled-posts', error);
    return json({ error: error instanceof Error ? error.message : 'Sync failed' }, 500);
  }
});
