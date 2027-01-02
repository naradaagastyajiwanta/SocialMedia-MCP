# Facebook Pages

Sumber: dokumentasi resmi Meta Graph API — Facebook Login & Pages API (Desember 2026). Versi Graph API yang dipakai: `v27.0` (konstanta `API_VERSION` di `src/platforms/facebook/api.ts`). Kode: `src/platforms/facebook/`. **Status: teruji nyata untuk OAuth, baca data, publish teks, dan delete (12 Des 2026); upload foto, video feed, dan Reel belum diuji nyata.**

## Cakupan: khusus Facebook Page

- Graph API **tidak** mendukung upload ke profil Facebook pribadi; adapter ini ditujukan untuk **Facebook Page** (`/{page-id}/feed`, `/{page-id}/photos`, `/{page-id}/videos`, `/{page-id}/video_reels`).
- Semua Facebook Page yang diberi akses saat OAuth akan disimpan sebagai akun terpisah di `list_accounts` dengan token Page masing-masing. Page yang tidak diperlukan bisa dihapus kapan saja lewat `disconnect_account`.

## Alur OAuth (diimplementasikan)

1. `connect_account` membuat `state` acak sekali pakai (10 menit) dan mengembalikan URL `https://www.facebook.com/v27.0/dialog/oauth` dengan `auth_type=rerequest`.
2. Pemilik akun menyetujui dan memilih satu Page; Meta mengarahkan ke `PUBLIC_BASE_URL/oauth/facebook/callback?code=...&state=...`.
3. Server menukar `code` menjadi User Access Token jangka pendek (`GET /oauth/access_token`), menukarnya menjadi User Access Token jangka panjang 60 hari (`grant_type=fb_exchange_token`), lalu memanggil `GET /me/accounts` untuk mengambil **Page Access Token** beserta metadata Page.
4. **Masa berlaku token:** Page Access Token yang diturunkan dari User Access Token jangka panjang **tidak memiliki tanggal kedaluwarsa terjadwal (`expiresAt: null`)**. Token tetap dapat dibatalkan kapan saja oleh Meta jika pengguna mengganti password, dicabut perannya di Page, mencabut akses app, atau melewati batas 90 hari data access tanpa aktivitas. Jika token ditolak (`code 190`/`102`), akun perlu dihubungkan ulang dengan `connect_account`.

Scope yang diminta: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`, `pages_read_user_content`, `read_insights`.

## Cara menyiapkan app di Meta for Developers

Anda dapat memakai ulang **Meta App** yang sama dengan Instagram (atau membuat app baru bertipe **Business**):

1. Buka `developers.facebook.com` → pilih app → tambahkan produk **Facebook Login for Business** (atau **Facebook Login**).
2. Di pengaturan **Facebook Login → Settings → Valid OAuth Redirect URIs**, daftarkan: `https://social.najworks.com/oauth/facebook/callback` (harus persis sama dengan `PUBLIC_BASE_URL` + `/oauth/facebook/callback`).
3. Di **App Settings → Basic**, salin **App ID** dan **App Secret** utama Meta App (bukan _Instagram App ID_) ke `.env` sebagai `FACEBOOK_APP_ID` dan `FACEBOOK_APP_SECRET`, lalu jalankan `pm2 restart social-mcp --update-env`.
4. Selama app berstatus _Development_, hanya akun yang memiliki peran di app (Admin/Developer/Tester) dan memiliki tugas konten (`CREATE_CONTENT` / Admin / Editor) di Page tersebut yang dapat terhubung dan memposting. Untuk akun publik atau Page milik pihak lain, ajukan App Review untuk permission di atas.
5. **Komentar (`pages_manage_engagement`):** Aktifkan permission `pages_manage_engagement` di Use case Page pada Meta App Dashboard. Page yang sudah terhubung sebelumnya **harus dihubungkan ulang** (`connect_account`) agar token baru memuat permission ini.

## Batas, opsi, dan publikasi (diimplementasikan)

| Jenis Post        | Cara Kerja                                                                                                          | Batas & Opsi                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Teks / Tautan     | `POST /{page-id}/feed` (`message`, opsional `link`)                                                                 | `caption` maks 63.206 karakter; `options.link` hanya tanpa media |
| Foto tunggal      | `POST /{page-id}/photos` (`url`, `published=true`, `message`)                                                       | URL `https://` publik                                            |
| Multi-foto (2–10) | Upload tiap foto (`published=false`), lalu `POST /{page-id}/feed` (`attached_media`)                                | Maks 10 gambar; tidak boleh dicampur dengan video                |
| Video Feed        | `POST graph-video.facebook.com/{page-id}/videos` (`file_url`, `description`, `title`)                               | Default (`options.mode="feed"`), opsional `options.title`        |
| Video Reel        | `/{page-id}/video_reels`: `start` → `rupload.facebook.com` (`file_url`) → polling `status` → `finish` (`PUBLISHED`) | Gunakan `options.mode="reel"`, opsional `options.share_to_feed`  |
| Hapus Post        | `DELETE /{post-id}`                                                                                                 | Hanya untuk post yang dipublikasikan melalui server ini          |
| Komentar / Balas  | `POST /{post-id}/comments` atau `POST /{comment-id}/comments` (`message`)                                           | Butuh `pages_manage_engagement`, dua langkah, tanpa retry        |

- Semua panggilan publikasi akhir (`feed`, foto tunggal, `videos`, `video_reels` `finish`) **tidak pernah di-retry otomatis**. Jika terjadi kegagalan jaringan saat langkah akhir, pesan error meminta memeriksa Page terlebih dahulu sebelum mengulang.

## Membaca Data & Perubahan Insights 2026

- **Profil (`get_profile_stats`):** `GET /{page-id}?fields=id,name,username,category,followers_count,fan_count`.
- **Daftar Post (`list_posts`):** `GET /{page-id}/posts` dengan ringkasan likes & comments.
- **Insights (`get_post_insights`):** Memakai metrik generasi baru (`post_media_view`, `post_total_media_view_unique`, `post_clicks`, `post_reactions_by_type_total`), karena metrik lama seperti `post_impressions` dan `post_impressions_unique` telah dideprekasi Meta pada pertengahan 2026. Jika permintaan gabungan ditolak karena salah satu metrik tidak tersedia (misalnya pada post teks saja atau Page kecil), adapter mencoba tiap metrik satu per satu.
- **Retensi Video (`get_video_retention`):** Untuk ID post Page (`{pageId}_{postId}`), memanggil `/{post-id}/insights` (`post_video_retention_graph`, `post_video_avg_time_watched`); untuk ID video/Reel langsung, memanggil `/{video-id}/video_insights` (`total_video_retention_graph`, `total_video_avg_time_watched`, `total_video_length`). Menghasilkan kurva retensi hingga 40 interval beserta rata-rata waktu tonton (`avgWatchSeconds`).
- **Komentar (`list_comments`):** `GET /{post-id}/comments?fields=id,message,created_time,from{name}`.

## Hasil uji nyata (12 Des 2026, Page "Narada Agastya Jiwanta")

Terbukti dengan Page nyata:

- [x] OAuth Facebook Login → `fb_exchange_token` → `/me/accounts` (mendukung multi-Page dalam satu callback, token Page disimpan dengan `expiresAt: null`). Catatan: di Meta App Dashboard → Use cases ("Manage everything on your Page"), permission `pages_manage_posts`, `pages_read_user_content`, dan `read_insights` wajib ditambahkan/diaktifkan terlebih dahulu agar tidak ditolak `Invalid Scopes`.
- [x] Baca profil Page (`get_profile_stats`), daftar post (`list_posts`), insights (`get_post_insights`: `post_media_view`, `post_total_media_view_unique`, `post_clicks`), dan komentar (`list_comments` kosong tanpa error).
- [x] Publish post teks (`POST /{page-id}/feed`) dan hapus post uji (`DELETE /{post-id}` via `delete_post` dua langkah).

Belum diuji nyata:

- [ ] Foto tunggal, multi-foto (`attached_media`), video feed (`graph-video.facebook.com`), dan Reel (`mode="reel"`).
- [ ] Posting komentar (`create_comment`) dan balas komentar (`reply_comment`) setelah `pages_manage_engagement` diaktifkan dan Page dihubungkan ulang.
