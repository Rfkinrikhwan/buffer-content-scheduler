-- Extra fields for Excel content calendar import + Gemini image prompts.
-- Safe to re-run.

ALTER TABLE public.scheduled_posts
  ADD COLUMN IF NOT EXISTS content_code text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS hook text,
  ADD COLUMN IF NOT EXISTS content_format text,
  ADD COLUMN IF NOT EXISTS cta text,
  ADD COLUMN IF NOT EXISTS design_prompt text,
  ADD COLUMN IF NOT EXISTS style_guide text;

CREATE UNIQUE INDEX IF NOT EXISTS scheduled_posts_content_code_uidx
  ON public.scheduled_posts (content_code)
  WHERE content_code IS NOT NULL AND content_code <> '';
