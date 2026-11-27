-- Automated Content Scheduler
-- Run in Supabase SQL Editor (production project).
-- Media utama: Cloudflare R2 (bucket Storage content-media hanya legacy).
-- Buffer secrets stay in Edge Function secrets — never in VITE_*.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.scheduled_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL DEFAULT '',
  caption text NOT NULL DEFAULT '',
  media_url text,
  media_type text NOT NULL DEFAULT 'image'
    CHECK (media_type IN ('image', 'video')),
  channels text[] NOT NULL DEFAULT '{}'::text[]
    CHECK (
      channels <@ ARRAY['instagram', 'facebook']::text[]
      AND cardinality(channels) >= 1
    ),
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'queued', 'sent_to_buffer', 'published', 'failed')),
  buffer_post_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scheduled_posts_caption_len CHECK (char_length(caption) <= 2200),
  CONSTRAINT scheduled_posts_title_len CHECK (char_length(title) <= 200)
);

CREATE INDEX IF NOT EXISTS scheduled_posts_status_scheduled_at_idx
  ON public.scheduled_posts (status, scheduled_at);

CREATE INDEX IF NOT EXISTS scheduled_posts_scheduled_at_idx
  ON public.scheduled_posts (scheduled_at DESC);

CREATE OR REPLACE FUNCTION public.set_scheduled_posts_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scheduled_posts_updated_at ON public.scheduled_posts;
CREATE TRIGGER trg_scheduled_posts_updated_at
  BEFORE UPDATE ON public.scheduled_posts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_scheduled_posts_updated_at();

-- Authenticated admins may manage drafts/queue/retry; sync job (service_role) owns Buffer fields.
CREATE OR REPLACE FUNCTION public.enforce_scheduled_posts_client_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_role text := coalesce(auth.role(), '');
BEGIN
  IF v_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('draft', 'queued') THEN
      RAISE EXCEPTION 'scheduled_posts: client may only create draft or queued posts';
    END IF;
    NEW.buffer_post_ids := '{}'::jsonb;
    NEW.error_message := NULL;
    NEW.created_by := auth.uid();
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.buffer_post_ids IS DISTINCT FROM OLD.buffer_post_ids THEN
      RAISE EXCEPTION 'scheduled_posts: buffer_post_ids is sync-job only';
    END IF;
    IF NEW.status IN ('sent_to_buffer', 'published')
       AND OLD.status IS DISTINCT FROM NEW.status THEN
      RAISE EXCEPTION 'scheduled_posts: % is sync-job only', NEW.status;
    END IF;
    -- Retry path: failed -> queued|draft is allowed; clear error when re-queueing.
    IF NEW.status = 'queued' AND OLD.status = 'failed' THEN
      NEW.error_message := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scheduled_posts_client_guard ON public.scheduled_posts;
CREATE TRIGGER trg_scheduled_posts_client_guard
  BEFORE INSERT OR UPDATE ON public.scheduled_posts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_scheduled_posts_client_guard();

ALTER TABLE public.scheduled_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scheduled_posts_select_admin ON public.scheduled_posts;
CREATE POLICY scheduled_posts_select_admin
  ON public.scheduled_posts
  FOR SELECT
  TO authenticated
  USING (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS scheduled_posts_insert_admin ON public.scheduled_posts;
CREATE POLICY scheduled_posts_insert_admin
  ON public.scheduled_posts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS scheduled_posts_update_admin ON public.scheduled_posts;
CREATE POLICY scheduled_posts_update_admin
  ON public.scheduled_posts
  FOR UPDATE
  TO authenticated
  USING (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  )
  WITH CHECK (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS scheduled_posts_delete_admin ON public.scheduled_posts;
CREATE POLICY scheduled_posts_delete_admin
  ON public.scheduled_posts
  FOR DELETE
  TO authenticated
  USING (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
    AND status IN ('draft', 'queued', 'failed')
  );

-- Public media bucket for Buffer (must remain publicly readable until publish time).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'content-media',
  'content-media',
  true,
  20971520, -- 20 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS content_media_public_read ON storage.objects;
CREATE POLICY content_media_public_read
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'content-media');

DROP POLICY IF EXISTS content_media_admin_insert ON storage.objects;
CREATE POLICY content_media_admin_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'content-media'
    AND coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS content_media_admin_update ON storage.objects;
CREATE POLICY content_media_admin_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'content-media'
    AND coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS content_media_admin_delete ON storage.objects;
CREATE POLICY content_media_admin_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'content-media'
    AND coalesce(auth.jwt() -> 'app_metadata' ->> 'role', auth.jwt() -> 'user_metadata' ->> 'role')
      IN ('admin', 'staff')
  );

NOTIFY pgrst, 'reload schema';
