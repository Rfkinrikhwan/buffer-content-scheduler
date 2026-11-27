-- Realtime untuk tabel scheduled_posts (UI ikut update saat cron mengubah status).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'scheduled_posts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.scheduled_posts;
  END IF;
END $$;
