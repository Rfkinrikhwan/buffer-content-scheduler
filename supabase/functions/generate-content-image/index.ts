/**
 * Generate Instagram carousel slides (1 image per slide) for a scheduled_posts draft
 * using Gemini, then upload each to Cloudflare R2.
 *
 * Auth: admin JWT (role admin|staff)
 * Secrets: GEMINI_API_KEY, R2_* (see _shared/r2.ts)
 * Optional: GEMINI_IMAGE_MODEL (default gemini-2.5-flash-image),
 *   POLLINATIONS_API_KEY + POLLINATIONS_IMAGE_MODEL (default flux).
 *
 * Gemini is primary (best Indonesian text rendering). When Gemini fails
 * (e.g. free-tier quota 0 without billing), and a Pollinations key is set,
 * generation automatically falls back to Pollinations so content keeps
 * flowing. Either way the bytes land in R2 and the UI is unchanged.
 *
 * Body: { post_id: string, slide?: number }  // slide 1-based; omit = all slides
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { readR2Config, uploadObjectToR2 } from '../_shared/r2.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY') || '';
const GEMINI_IMAGE_MODEL = Deno.env.get('GEMINI_IMAGE_MODEL') || 'gemini-2.5-flash-image';
// Branding diatur lewat secret agar project bisa dipakai brand lain.
const BRAND_NAME = Deno.env.get('BRAND_NAME') || 'Brand Anda';
const BRAND_STYLE = Deno.env.get('BRAND_STYLE') ||
  'Palet warna konsisten dan harmonis, latar putih/krem, tipografi judul bold, body clean. Hindari collage multi-slide.';
const POLLINATIONS_API_KEY = Deno.env.get('POLLINATIONS_API_KEY') || '';
const POLLINATIONS_IMAGE_MODEL = Deno.env.get('POLLINATIONS_IMAGE_MODEL') || 'flux';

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

type SlideBrief = { index: number; total: number; brief: string };

/** Split Excel design prompt into per-slide briefs. */
function splitDesignPromptIntoSlides(designPrompt: string): SlideBrief[] {
  const text = (designPrompt || '').trim();
  if (!text) return [{ index: 1, total: 1, brief: 'Cover feed Instagram 1:1 untuk brand.' }];

  const countMatch = text.match(/(\d+)\s*slide/i);
  let total = countMatch ? Math.min(Math.max(Number(countMatch[1]), 1), 8) : 1;

  // Explicit "Slide N" / "Slide N-M" segments
  const re = /Slide\s*(\d+)(?:\s*[-–]\s*(\d+))?/gi;
  const markers: Array<{ start: number; from: number; to: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    markers.push({ start: m.index, from, to });
    total = Math.max(total, to);
  }

  if (!markers.length) {
    return [{ index: 1, total: 1, brief: text }];
  }

  const briefs = new Map<number, string>();
  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i];
    const end = i + 1 < markers.length ? markers[i + 1].start : text.length;
    const chunk = text.slice(cur.start, end).trim();
    for (let s = cur.from; s <= cur.to; s++) {
      const existing = briefs.get(s) || '';
      briefs.set(s, existing ? `${existing}\n${chunk}` : chunk);
    }
  }

  total = Math.max(total, ...briefs.keys());
  const slides: SlideBrief[] = [];
  for (let i = 1; i <= total; i++) {
    slides.push({
      index: i,
      total,
      brief: (briefs.get(i) || `Slide ${i} dari ${total}: lanjutkan narasi carousel sesuai brief keseluruhan.`).trim(),
    });
  }
  return slides;
}

function buildSlideImagePrompt(input: {
  title?: string | null;
  hook?: string | null;
  styleGuide?: string | null;
  category?: string | null;
  slide: SlideBrief;
  fullDesignPrompt?: string | null;
}): string {
  const style = (input.styleGuide || '').trim();
  const title = (input.title || '').trim();
  const hook = (input.hook || '').trim();
  const { index, total, brief } = input.slide;

  const parts = [
    `Create ONE standalone Instagram carousel slide image.`,
    `Aspect ratio MUST be 1:1 (square, ~1080x1080).`,
    `This is slide ${index} of ${total} — generate ONLY this single slide as a full-bleed square frame.`,
    `CRITICAL RULES (must follow):`,
    `- Do NOT create a collage, mosaic, storyboard, contact sheet, or grid of multiple slides.`,
    `- Do NOT show 2x2, 1x4, or any multi-panel layout inside one image.`,
    `- Do NOT draw other slides as thumbnails or mini-previews.`,
    `- The entire canvas is ONE slide only.`,
    `Brand: ${BRAND_NAME}.`,
    `Prefer clean illustrated / flat social-media graphic design with readable Indonesian text.`,
  ];

  if (style) parts.push(`Brand style guide (mandatory):\n${style}`);
  if (title) parts.push(`Content topic / judul: ${title}`);
  if (hook) parts.push(`Hook caption: ${hook}`);
  if (input.category) parts.push(`Category: ${input.category}`);

  parts.push(`Slide-specific design brief:\n${brief}`);

  if (input.fullDesignPrompt && total > 1) {
    parts.push(
      `Full carousel context (for consistency only — still output ONLY slide ${index}):\n${input.fullDesignPrompt}`,
    );
  }

  parts.push(
    `Output a single finished square image for slide ${index}/${total}. No multi-slide grid.`,
  );
  return parts.join('\n\n');
}

function extractImageBase64(geminiJson: any): { mime: string; data: string } | null {
  const parts = geminiJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  for (const part of parts) {
    const inline = part.inlineData || part.inline_data;
    if (inline?.data) {
      return {
        mime: inline.mimeType || inline.mime_type || 'image/png',
        data: inline.data,
      };
    }
  }
  return null;
}

async function generateOneImage(prompt: string): Promise<{ mime: string; bytes: Uint8Array; provider: string }> {
  const geminiUrl =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_IMAGE_MODEL)}:generateContent` +
    `?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  try {
    const geminiRes = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
        },
      }),
      signal: AbortSignal.timeout(120000),
    });

    const geminiText = await geminiRes.text();
    let geminiJson: any = {};
    try {
      geminiJson = geminiText ? JSON.parse(geminiText) : {};
    } catch {
      throw new Error(`Gemini response invalid: ${geminiText.slice(0, 300)}`);
    }
    if (!geminiRes.ok) {
      const msg = geminiJson?.error?.message || geminiText.slice(0, 400) || `HTTP ${geminiRes.status}`;
      // Free-tier image quota is 0 on projects without billing — the most
      // common cause of 429 here. Translate it so the admin UI is actionable.
      if (geminiRes.status === 429 || /quota|billing/i.test(msg)) {
        throw new Error(
          'Kuota gratis Gemini untuk buat gambar habis (limit 0). Aktifkan billing di project Google Cloud untuk API key ini, lalu coba lagi.',
        );
      }
      throw new Error(`Gemini gagal: ${msg}`);
    }

    const image = extractImageBase64(geminiJson);
    if (!image) {
      throw new Error('Gemini tidak mengembalikan gambar. Cek model / kuota API.');
    }
    const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
    return { mime: image.mime, bytes, provider: 'gemini' };
  } catch (geminiErr) {
    // Automatic fallback so content keeps flowing when Gemini is unavailable.
    if (!POLLINATIONS_API_KEY) throw geminiErr;
    console.warn('gemini failed, trying pollinations fallback:', geminiErr instanceof Error ? geminiErr.message : geminiErr);
    return await generateOneImagePollinations(prompt);
  }
}

/**
 * Pollinations fallback (OpenAI-compatible). Same square brief, 1024x1024,
 * base64 back so the R2 upload path below is shared. Appends a spelling
 * guard because weaker models garble Indonesian text and logos.
 */
async function generateOneImagePollinations(prompt: string): Promise<{ mime: string; bytes: Uint8Array; provider: string }> {
  const guardedPrompt =
    `${prompt}\n\nRender every word with exact correct Indonesian spelling — no gibberish letters, no fake logos, no watermark, no extra badges or buttons.`;
  const res = await fetch('https://gen.pollinations.ai/v1/images/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${POLLINATIONS_API_KEY}`,
      // Cloudflare in front of the API rejects non-browser user agents (403).
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    },
    body: JSON.stringify({
      prompt: guardedPrompt,
      model: POLLINATIONS_IMAGE_MODEL,
      size: '1024x1024',
      response_format: 'b64_json',
    }),
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Pollinations response invalid: ${text.slice(0, 300)}`);
  }
  if (!res.ok) {
    throw new Error(`Pollinations gagal: ${body?.error?.message || text.slice(0, 400) || `HTTP ${res.status}`}`);
  }
  const b64 = body?.data?.[0]?.b64_json;
  if (!b64) throw new Error('Pollinations tidak mengembalikan gambar.');
  return { mime: 'image/jpeg', bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), provider: 'pollinations' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
      return json({ error: 'Supabase env belum lengkap.' }, 500);
    }
    if (!GEMINI_API_KEY) {
      return json({ error: 'GEMINI_API_KEY belum di-set di secrets Supabase.' }, 500);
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

    let body: { post_id?: string; slide?: number } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const postId = body.post_id?.trim();
    if (!postId) return json({ error: 'post_id wajib.' }, 400);

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: post, error: postErr } = await admin
      .from('scheduled_posts')
      .select('*')
      .eq('id', postId)
      .maybeSingle();
    if (postErr) return json({ error: postErr.message }, 500);
    if (!post) return json({ error: 'Post tidak ditemukan.' }, 404);
    if (!['draft', 'queued', 'failed'].includes(post.status)) {
      return json({ error: 'Hanya draft/antrian/gagal yang bisa digenerate ulang.' }, 400);
    }

    const styleGuide =
      (post.style_guide || '').trim() ||
      BRAND_STYLE;

    const allSlides = splitDesignPromptIntoSlides(post.design_prompt || '');
    const targetSlides = body.slide
      ? allSlides.filter((s) => s.index === Number(body.slide))
      : allSlides;
    if (!targetSlides.length) {
      return json({ error: `Slide ${body.slide} tidak ditemukan di prompt desain.` }, 400);
    }

    const existingUrls: string[] = Array.isArray(post.media_urls)
      ? post.media_urls.filter((u: unknown) => typeof u === 'string')
      : [];
    const nextUrls = [...existingUrls];
    while (nextUrls.length < allSlides.length) nextUrls.push('');

    const code = (post.content_code || post.id.slice(0, 8)).replace(/[^a-zA-Z0-9_-]/g, '');
    const generated: Array<{ slide: number; media_url: string; provider: string }> = [];

    for (const slide of targetSlides) {
      const prompt = buildSlideImagePrompt({
        title: post.title,
        hook: post.hook,
        styleGuide,
        category: post.category,
        slide,
        fullDesignPrompt: post.design_prompt,
      });

      const { mime, bytes, provider } = await generateOneImage(prompt);
      const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'png';
      const fileName = `content/ai/${code}-s${slide.index}-${Date.now()}.${ext}`;

      let publicUrl: string;
      try {
        publicUrl = await uploadObjectToR2(r2, fileName, bytes, mime);
      } catch (err) {
        return json({
          error: `Upload R2 gagal (slide ${slide.index}): ${err instanceof Error ? err.message : String(err)}`,
        }, 500);
      }

      nextUrls[slide.index - 1] = publicUrl;
      generated.push({ slide: slide.index, media_url: publicUrl, provider });
    }

    const mediaUrls = nextUrls.filter(Boolean);
    const cover = mediaUrls[0] || null;

    const { error: updErr } = await admin
      .from('scheduled_posts')
      .update({
        media_url: cover,
        media_urls: mediaUrls,
        media_type: 'image',
        updated_at: new Date().toISOString(),
      })
      .eq('id', postId);
    if (updErr) return json({ error: updErr.message }, 500);

    return json({
      success: true,
      media_url: cover,
      media_urls: mediaUrls,
      generated,
      slides_total: allSlides.length,
      model: GEMINI_IMAGE_MODEL,
    });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
