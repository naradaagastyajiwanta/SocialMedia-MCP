# YouTube

Sumber: dokumentasi resmi YouTube Data API v3 dan Google OAuth 2.0 (Desember 2026). Kode: `src/platforms/youtube/`. **Status: kode selesai, diuji hanya terhadap fixture turunan dokumentasi. Uji nyata menunggu OAuth client Google.**

## Alur OAuth (diimplementasikan)

1. `connect_account` → URL `accounts.google.com/o/oauth2/v2/auth` dengan `access_type=offline` dan `prompt=consent` (supaya Google selalu mengembalikan **refresh token**).
2. Callback `PUBLIC_BASE_URL/oauth/youtube/callback`; kode ditukar di `oauth2.googleapis.com/token`.
3. Tanpa refresh token, koneksi **ditolak** (access token hanya hidup ±1 jam). Pesan menyuruh mencabut izin lama di myaccount.google.com/permissions lalu menghubungkan ulang.
4. Channel dibaca lewat `channels?mine=true`; akun Google tanpa channel ditolak.
5. Access token **tidak di-refresh di latar belakang** (`proactiveRefreshSeconds: 0`). `tokenService` me-refresh sesaat sebelum dipakai (sisa < 2 menit atau sudah lewat), satu refresh bersama untuk panggilan paralel. `invalid_grant` → `AUTH_EXPIRED` (hubungkan ulang).

Scope: `youtube.upload`, `youtube.readonly` dan `youtube.force-ssl`. Yang terakhir **wajib untuk membaca komentar** (uji nyata: dengan `readonly` saja, `commentThreads.list` menjawab "insufficient authentication scopes") dan untuk menghapus video. Scope ini luas (bisa mengelola komentar dan video), tetapi server hanya memanggil baca komentar dan hapus video lewat `delete_post`.

## Cara membuat OAuth client (sekali, oleh pemilik akun)

1. console.cloud.google.com → proyek baru → aktifkan **YouTube Data API v3** dan **YouTube Analytics API** (`youtubeanalytics.googleapis.com`, wajib untuk `get_account_insights` dan `get_video_retention`).
2. OAuth consent screen: tipe External, tambahkan akun sendiri sebagai **Test user**. Status _Testing_ membuat refresh token **kedaluwarsa dalam 7 hari**; untuk pemakaian harian, ubah ke _In production_ (akan tampil peringatan "unverified app", aman untuk akun sendiri).
3. Credentials → Create → OAuth client ID → **Web application**; Authorized redirect URI: `https://<domain>/oauth/youtube/callback`.
4. Isi `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_BASE_URL` di `.env`. Jangan kirim lewat chat.

## Upload (diimplementasikan)

Alur resumable: unduh video (HTTPS publik, maks 200 MB, lihat `src/core/media-download.ts`) → `POST upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` dengan metadata → URL sesi di header `Location` → `PUT` byte. Video baru ada setelah `PUT` sukses.

- Satu video per draft. Judul: `options.title` atau baris pertama caption (maks 100 karakter, tanpa `<` `>`). Deskripsi: caption (maks 5000 byte).
- `options.privacy`: `private` (**default kita**, karena default API adalah publik), `unlisted`, `public`.
- `options.made_for_kids` **wajib** (true/false): YouTube mewajibkan deklarasi.
- Opsional: `options.tags` (daftar string, total ≤ 500 karakter), `options.category_id` (default `22`).
- `PUT` **tidak pernah di-retry**. Bila koneksi putus saat mengirim, hasilnya dilaporkan "tidak pasti, cek YouTube Studio" agar tidak membuat video ganda.

## Membaca data (diimplementasikan)

`channels` (profil, subscriber; bisa tersembunyi), `playlistItems` pada playlist uploads → `videos` (statistik & durasi ISO), `commentThreads`, serta **YouTube Analytics API v2** (`/v2/reports` dengan scope `yt-analytics.readonly`):

- `get_post_insights`: `views`, `likes`, `comments`, ditambah `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage`, `shares`, `subscribersGained`.
- `get_account_insights`: agregat channel (`views`, `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage`, `likes`, `shares`, `subscribersGained`).
- `get_video_retention`: kurva retensi per video (`dimensions=elapsedVideoTimeRatio`, `metrics=audienceWatchRatio,relativeRetentionPerformance`), menghasilkan hingga 100 titik posisi `0.01..1.00`, estimasi detik (`seconds`), persentase penonton (`watchPct`), dan performa relatif (`relativePerformance`, skala `0..1` dengan `0.5` rata-rata).

## Komentar (diimplementasikan)

- **Buat komentar (`create_comment`):** `POST youtube/v3/commentThreads?part=snippet` (`snippet.videoId`, `snippet.topLevelComment.snippet.textOriginal`).
- **Balas komentar (`reply_comment`):** `POST youtube/v3/comments?part=snippet` (`snippet.parentId`, `snippet.textOriginal`).
- Keduanya memakai scope `youtube.force-ssl` yang sudah diminta (tidak perlu reconnect), memakan **50 unit kuota** per panggilan, memakai konfirmasi dua langkah, dan **tidak pernah di-retry otomatis**.

## Kuota dan kebijakan: hal yang perlu diverifikasi

Rencana awal saya menyebut biaya upload 1600 unit dan "proyek belum diaudit dipaksa privat". **Dokumentasi terbaru tidak lagi mendukung dua klaim itu apa adanya.** Karena itu kode tidak bergantung pada angka kuota: ia hanya memetakan error `quotaExceeded` dkk menjadi `RATE_LIMITED` ("reset tengah malam Pasifik"). Sebelum mengunggah rutin, buka halaman _Quota and Compliance Audits_ resmi dan periksa kuota harian serta aturan proyek belum diaudit untuk proyek Anda.

## Hasil uji nyata (6 Des 2026, channel pribadi)

Terbukti dengan channel nyata:

- [x] Login Google dengan refresh token; access token ±1 jam di-refresh otomatis sesaat sebelum dipakai.
- [x] Profil channel, daftar video (`playlistItems` + `videos`), insight (views/likes/comments).
- [x] Komentar: **butuh scope `youtube.force-ssl`**. Dengan `youtube.readonly` saja jawabannya "insufficient authentication scopes".
- [x] Upload resumable video kecil (1,1 MB) sebagai `private`, lalu `delete_post` (`videos.delete`).
- [x] Pemisah scope di URL otorisasi harus `%20`; `+` ditolak Google (`invalid_scope`).
- [x] Proyek Google Cloud yang dipakai tidak menolak upload.

Belum diuji nyata:

- [ ] Kuota harian sebenarnya dan perilaku saat habis (kode memetakan `quotaExceeded` ke `RATE_LIMITED`).
- [ ] Upload video besar (batas kode 200 MB) dan privasi `public`/`unlisted`.
- [ ] Pembaruan refresh token yang kedaluwarsa (consent screen berstatus Testing mencabut refresh token setelah 7 hari).
- [ ] YouTube Analytics API (belum dibuat).
- [ ] Posting komentar (`create_comment`) dan balas komentar (`reply_comment`).

## Hapus video

Tool `delete_post` memanggil `DELETE youtube/v3/videos?id=<id>` dan terbukti di uji nyata. Id harus berbentuk id video YouTube.
