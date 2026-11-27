# Content Scheduler (SvelteKit + Supabase + Buffer)

Jadwal konten otomatis untuk **Instagram, Facebook Page, dan TikTok** lewat Buffer.
Project mandiri.

## Fitur
- Kalender bulanan + daftar (filter status, cari judul/caption/kode), badge gagal.
- Buat/edit jadwal: caption (maks 2200), media gambar/video/carousel (maks 8 slide, urutkan/hapus), channel, tanggal-jam, status Draft/Antri.
- Upload media ke Cloudflare R2 (maks 20 MB) lewat Edge Function.
- Import Excel Content Calendar (draft massal; kode sama = update draft).
- Generate gambar AI per slide (Gemini, fallback Pollinations) → R2.
- Sync ke Buffer (manual per post/semua, atau cron): `customScheduled` + `dueAt`, metadata per channel
  (IG `reel`/`post`, Facebook `post`, TikTok), retry per channel tanpa duplikasi.
- Edit caption/jadwal post yang sudah di Buffer (`editPost`), hapus post ikut terhapus dari antrian Buffer.
- Deteksi terbit: cron mengecek status Buffer → `published`, atau `failed` bila Buffer melaporkan error.
- Realtime: status berubah live di UI.
- Keamanan: RLS (role `admin`/`staff`), trigger penjaga (klien tak bisa set `sent_to_buffer`/`published`),
  secret Buffer hanya di Edge Function, cron butuh `CRON_SECRET`, URL media wajib HTTPS + allowlist.

## Setup (sekali)
1. `npm install` → salin `.env.example` ke `.env`, isi `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY`.
2. Supabase SQL Editor: jalankan `supabase/migrations/01_…` sampai `05_realtime.sql` berurutan
   (`06_cron_optional.sql` bila ingin cron dari Supabase).
3. Buat user admin di Supabase Auth, lalu set role: `app_metadata` `{"role":"admin"}`
   (SQL: `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}' where email='you@x.com';`).
4. Buffer: hubungkan IG/Facebook/TikTok, buat API key, catat channel ID tiap channel.
5. R2: buat bucket, aktifkan akses publik (r2.dev atau custom domain), buat API token.
6. Secret Edge Function:
   ```bash
   supabase secrets set \
     BUFFER_API_KEY=... BUFFER_CHANNEL_ID_INSTAGRAM=... BUFFER_CHANNEL_ID_FACEBOOK=... BUFFER_CHANNEL_ID_TIKTOK=... \
     CRON_SECRET="$(openssl rand -hex 32)" \
     R2_ACCOUNT_ID=... R2_BUCKET=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_PUBLIC_BASE_URL=https://assets.contoh.com \
     GEMINI_API_KEY=... BRAND_NAME="Nama Brand" BRAND_STYLE="palet & gaya visual brand" \
     --project-ref <ref>
   ```
7. Deploy:
   ```bash
   supabase functions deploy sync-scheduled-posts --project-ref <ref>
   supabase functions deploy upload-content-media --project-ref <ref> --no-verify-jwt
   supabase functions deploy generate-content-image --project-ref <ref> --no-verify-jwt
   ```
8. Cron (pilih satu): `06_cron_optional.sql`, atau VPS:
   `0 */3 * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" -d '{}' https://<ref>.supabase.co/functions/v1/sync-scheduled-posts`
9. `npm run dev`. Produksi: `npm run build` (static SPA, folder `build/`).

## Alur status
`draft` → `queued` → (sync) `sent_to_buffer` → (cron) `published` | `failed` (perbaiki → Antri → Sync ulang).
Sync hanya mendorong post yang `scheduled_at`-nya dalam `BUFFER_SYNC_WINDOW_HOURS` (default 48 jam).

## Catatan penting
- Facebook menolak Reel via Buffer ("unable to process media"): video ke Facebook dikirim sebagai post biasa.
- Post yang sudah terbit tidak bisa dihapus lewat API; hapus di dashboard Buffer.
- Plan Buffer gratis punya batas request (100/15 menit); cron 3 jam sekali aman.
- Rencana awal ada di `docs/RENCANA_AWAL.md`, detail teknis di `docs/CONTENT_SCHEDULER_SETUP.md`.
