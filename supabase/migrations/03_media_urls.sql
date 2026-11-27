-- Carousel slide URLs + ensure style_guide column exists (from prior meta migration).
ALTER TABLE public.scheduled_posts
  ADD COLUMN IF NOT EXISTS media_urls jsonb NOT NULL DEFAULT '[]'::jsonb;
