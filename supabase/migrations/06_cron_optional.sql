-- OPSIONAL: cron sync langsung dari Supabase (tanpa VPS) memakai pg_cron + pg_net.
-- Ganti <PROJECT_REF> dan <CRON_SECRET> (sama dengan secret Edge Function), lalu jalankan.
-- Aktifkan dulu extension: Dashboard → Database → Extensions → pg_cron, pg_net.
SELECT cron.schedule(
  'sync-scheduled-posts',
  '0 */3 * * *',
  $$
  SELECT net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/sync-scheduled-posts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <CRON_SECRET>'
    ),
    body := '{}'::jsonb
  );
  $$
);
-- Hapus jadwal:  SELECT cron.unschedule('sync-scheduled-posts');
