## Implementation status (2026-08-14)

Implemented with these hardenings:

- Edge Function `sync-scheduled-posts` + shared `buffer.ts` (Buffer GraphQL `customScheduled` / `dueAt` / `assets.image|video.url`)
- SQL: `supabase-scheduled-posts.sql` — table, indexes, RLS, client-guard trigger, `content-media` bucket
- Admin UI: `/content-scheduler` (+ new/edit)
- Secrets: Buffer + `CRON_SECRET` only via Supabase secrets (documented in `CONTENT_SCHEDULER_SETUP.md`)
- Media: Cloudflare R2 public URLs (Edge upload). Legacy Supabase `content-media` still allowed by sync.

Original plan below remains the product intent; prefer the setup doc for exact field names and deploy steps.


## Goal
Build a feature inside the existing admin platform that lets the owner:
1. Import/generate content into a content calendar
2. Store generated media in R2 storage
3. Schedule posts (date/time + target channels: Instagram, Facebook)
4. Automatically push those scheduled posts to Buffer via its GraphQL API
5. Buffer publishes the post to Instagram & Facebook at the scheduled time — no manual dashboard interaction needed

## Stack Context
- Frontend/backend: SvelteKit
- Database: Supabase (Postgres)
- Media storage: Cloudflare R2 (public bucket, gives public URLs for media)
- External service: Buffer GraphQL API (`https://api.buffer.com`)

## Prerequisites (manual, one-time, done in Buffer dashboard before coding)
- [ ] Facebook Page created and linked to the Instagram Business account (your brand account)
- [ ] Buffer account created (Free plan is sufficient to start)
- [ ] Instagram and Facebook channels connected inside Buffer
- [ ] Personal API Key generated in Buffer → Settings → API
- [ ] Note down `organizationId` and `channelId` for each connected channel (via Buffer's API Explorer, run a query fetching organizations → channels)

## Environment Variables
```
BUFFER_API_KEY=<personal api key>
BUFFER_API_URL=https://api.buffer.com
BUFFER_ORG_ID=<organization id>
BUFFER_CHANNEL_ID_INSTAGRAM=<channel id>
BUFFER_CHANNEL_ID_FACEBOOK=<channel id>
```
Store server-side only (SvelteKit `.env`, never expose to client). All Buffer calls happen from backend/server routes, never from the browser.

## Data Model (Supabase)

### Table: `scheduled_posts`
| Column | Type | Notes |
|---|---|---|
| id | uuid, pk | default gen_random_uuid() |
| title | text | internal label |
| caption | text | post caption text |
| media_url | text | public R2 URL |
| media_type | text | 'image' or 'video' |
| channels | text[] | e.g. `['instagram','facebook']` |
| scheduled_at | timestamptz | when it should publish |
| status | text | 'draft' \| 'queued' \| 'sent_to_buffer' \| 'published' \| 'failed' |
| buffer_post_ids | jsonb | map of channel -> buffer post id, for tracking/debug |
| error_message | text, nullable | populated if status = 'failed' |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now() |

## Core Flow (matches your diagram)

1. **Import/Generate content** → content saved as row in `scheduled_posts` with status `draft`, media uploaded to R2, `media_url` stored.
2. **Set schedule** → user (or automated calendar import) sets `scheduled_at` and `channels`, status becomes `queued`.
3. **Sync job pushes to Buffer** → a scheduled job (see below) finds `queued` posts whose `scheduled_at` is coming up within the sync window, and calls Buffer's `createPost` mutation once per channel.
4. **Update status** → on success, save returned Buffer post id(s) into `buffer_post_ids`, set status `sent_to_buffer`.
5. **Buffer publishes** → Buffer handles the actual publish to IG/FB at `scheduled_at`. (Optional: poll Buffer later to confirm `published` status — see Phase 2.)

## Why push to Buffer ahead of time, not exactly at publish time
Buffer's own scheduler is the thing that fires at `scheduled_at` — your job's responsibility is just to **create the post in Buffer's queue** with the correct `scheduledAt` field, ideally a comfortable window ahead of time (e.g. run the sync job every few hours, push anything scheduled in the next 48h). This avoids relying on your own infrastructure to fire the publish at the exact minute.

## Buffer API Integration Details

**Endpoint:** `POST https://api.buffer.com/graphql` (confirm exact path in Buffer's dev docs/API Explorer before coding — test manually first)

**Auth header:**
```
Authorization: Bearer <BUFFER_API_KEY>
Content-Type: application/json
```

**Example mutation (verify exact schema/fields in Buffer's live API Explorer first — schema may differ slightly):**
```graphql
mutation CreatePost($input: CreatePostInput!) {
  createPost(input: $input) {
    ... on Post {
      id
      status
    }
  }
}
```
```json
{
  "input": {
    "organizationId": "BUFFER_ORG_ID",
    "channelId": "BUFFER_CHANNEL_ID_INSTAGRAM",
    "content": {
      "text": "caption here",
      "media": [{ "url": "https://r2-public-url/..." }]
    },
    "scheduledAt": "2026-08-20T09:00:00Z"
  }
}
```

**Rate limits (Free plan):** 100 req / 15 min, 100 req / 24h, 3,000 req / 30 days. A daily cron job handling a handful of posts won't come close to this.

## Implementation Tasks (for the AI agent)

1. **Supabase migration**: create `scheduled_posts` table per schema above.
2. **R2 upload helper**: function to upload generated media, return public URL.
3. **Buffer API client module** (`src/lib/server/buffer.ts` or similar):
   - `createBufferClient()` — wraps fetch with auth header
   - `fetchChannels(organizationId)` — for initial setup/debugging, list channels + ids
   - `createPost({channelId, organizationId, caption, mediaUrl, scheduledAt})` — calls the mutation, returns post id or throws
4. **Admin UI**:
   - Calendar/list view of `scheduled_posts` with status badges
   - Form to create/edit a scheduled post (caption, media upload, channel checkboxes, datetime picker)
5. **Sync job** (SvelteKit server route hit by a cron trigger, e.g. Supabase Edge Function scheduled trigger, or existing VPS cron):
   - Query `scheduled_posts` where `status = 'queued'` and `scheduled_at` within next 48h
   - For each channel in `channels`, call `createPost`
   - On success: update `buffer_post_ids`, set `status = 'sent_to_buffer'`
   - On failure: set `status = 'failed'`, save `error_message`, do NOT retry automatically (surface in admin UI for manual retry)
6. **Error visibility**: simple admin dashboard indicator for `failed` posts so the owner notices without checking logs.
7. **(Phase 2, optional)**: polling job or webhook to confirm actual publish success/failure from Buffer, update status to `published`.

## Testing Checklist
- [ ] Manually test `createPost` mutation via Buffer's API Explorer first, confirm exact field names/types before writing code
- [ ] Test with 1 dummy post scheduled a few minutes out, confirm it appears in Buffer's queue UI
- [ ] Confirm it actually publishes to IG and FB at the scheduled time
- [ ] Test failure path (e.g. invalid channelId) — confirm error is caught and saved, not silently swallowed
- [ ] Confirm R2 media URLs are publicly accessible (Buffer needs to fetch them)

## Out of Scope (for now)
- TikTok (separate integration path — Buffer supports it too, but confirm during setup whether TikTok channel connection in Buffer needs anything extra)
- Analytics/insights pull-back from Buffer
- Multi-business/multi-tenant support (this plan assumes single business, single Buffer org)