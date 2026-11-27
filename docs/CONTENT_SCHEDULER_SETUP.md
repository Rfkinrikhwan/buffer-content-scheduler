# Content Scheduler — setup & security notes

Plan file: `docs/RENCANA_AWAL.md`

## Architecture decisions (vs original plan)

1. **No Buffer secrets in the SPA.** Admin is `adapter-static`; anything `VITE_*` ships to the browser. Buffer calls live in Edge Function `sync-scheduled-posts`.
2. **Media storage = Cloudflare R2** (public HTTPS URL for Buffer). Upload via Edge Functions (`generate-content-image`, `upload-content-media`). Legacy Supabase `content-media` URLs still accepted by sync.
3. **Buffer GraphQL fields (live API):** `mode: customScheduled`, `dueAt`, `assets: [{ image: { url } }]` / `video`. Not the draft `scheduledAt` / `content.media` shape in the early plan.
4. **RLS + DB trigger:** clients may only create/update `draft|queued` (retry from `failed`). `sent_to_buffer` / `published` / `buffer_post_ids` are sync-job (service_role) only.
5. **Cron auth:** `CRON_SECRET` required. Manual sync from Admin uses the logged-in admin JWT.

## One-time setup

1. Run SQL: `supabase/migrations/supabase/migrations/01_scheduled_posts.sql`
2. Buffer dashboard: connect IG + Facebook, create API key, copy channel IDs
3. Set secrets on the Supabase project:

```bash
supabase secrets set \
  BUFFER_API_KEY=... \
  BUFFER_CHANNEL_ID_INSTAGRAM=... \
  BUFFER_CHANNEL_ID_FACEBOOK=... \
  CRON_SECRET="$(openssl rand -hex 32)" \
  --project-ref <ref>
```

4. Deploy function (from either repo that contains it):

```bash
supabase functions deploy sync-scheduled-posts --project-ref <ref>
```

5. VPS cron every few hours (example):

```bash
0 */3 * * * curl -fsS -X POST \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{}' \
  "https://<ref>.supabase.co/functions/v1/sync-scheduled-posts"
```

## Admin UI

- Sidebar → **Jadwal Konten** (`/content-scheduler`)
- **Import Excel** — parse Content Calendar + Caption Feed + Prompt Desain → draft massal
- **Generate gambar AI** (ikon Sparkles) — Edge Function `generate-content-image` + `GEMINI_API_KEY`
- Create/edit drafts or queue posts, upload media, Sync / retry failed rows

## Gemini image setup

```bash
supabase secrets set \
  GEMINI_API_KEY=... \
  GEMINI_IMAGE_MODEL=gemini-2.5-flash-image \
  R2_ACCOUNT_ID=<account-id> \
  R2_BUCKET=nama-bucket \
  R2_ACCESS_KEY_ID=... \
  R2_SECRET_ACCESS_KEY=... \
  R2_PUBLIC_BASE_URL=https://assets.contoh.com \
  --project-ref <ref>

supabase functions deploy generate-content-image --project-ref <ref> --no-verify-jwt
supabase functions deploy upload-content-media --project-ref <ref> --no-verify-jwt
supabase functions deploy sync-scheduled-posts --project-ref <ref>
```

**Penting:** URL `https://….r2.cloudflarestorage.com/nama-bucket` adalah **endpoint API upload**, bukan URL publik. Di Cloudflare → R2 → bucket → Settings → **Public access** → enable `r2.dev` subdomain (atau custom domain). Itu yang diisi ke `R2_PUBLIC_BASE_URL`.

Also run:
- `supabase-scheduled-posts-calendar-meta.sql` — Excel metadata (`style_guide`, `design_prompt`, …)
- `supabase-scheduled-posts-media-urls.sql` — carousel `media_urls` jsonb

**Generate gambar** membuat **satu file per slide** (bukan grid 4-in-1). File di R2: `content/ai/...`. Buffer sync mengirim semua URL di `assets`.

Import Excel: style guide diambil dari baris header exact `Style Guide Visual` (bukan kalimat instruksi di atasnya). Draft lama tanpa style guide → **import ulang** Excel.

## Out of scope (unchanged)

TikTok, Buffer analytics, multi-tenant, auto-confirm `published` from Buffer (Phase 2).
