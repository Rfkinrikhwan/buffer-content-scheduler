-- Allow 'tiktok' as a scheduled_posts channel. Run in Supabase SQL Editor.
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.scheduled_posts'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%instagram%'
  LOOP
    EXECUTE format('ALTER TABLE public.scheduled_posts DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE public.scheduled_posts
  ADD CONSTRAINT scheduled_posts_channels_check CHECK (
    channels <@ ARRAY['instagram', 'facebook', 'tiktok']::text[]
    AND cardinality(channels) >= 1
  );

NOTIFY pgrst, 'reload schema';
