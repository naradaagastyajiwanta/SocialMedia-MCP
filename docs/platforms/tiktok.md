# TikTok

Sumber: dokumentasi resmi TikTok for Developers — Login Kit OAuth v2, Display API v2, dan Content Posting API v2 (Desember 2026). Kode: `src/platforms/tiktok/`. **Status: kode selesai, diuji hanya terhadap fixture turunan dokumentasi. Uji nyata menunggu app TikTok di Developer Portal.**

## Alur OAuth (diimplementasikan)

1. `connect_account` → URL `https://www.tiktok.com/v2/auth/authorize/` dengan `client_key`, `response_type=code`, `scope` (dipisah koma `,`), `redirect_uri`, dan `state`.
2. Callback `PUBLIC_BASE_URL/oauth/tiktok/callback`; kode ditukar di `POST https://open.tiktokapis.com/v2/oauth/token/`.
3. Tanpa `refresh_token`, koneksi **ditolak** (access token Login Kit hanya hidup **24 jam** / 86.400 detik). Refresh token berlaku **365 hari**.
4. **Rotasi refresh token:** Setiap kali token di-refresh, TikTok mengembalikan `refresh_token` baru dan **langsung membatalkan `refresh_token` lama**. Karena itu:
   - `proactiveRefreshSeconds` diatur `0` (tidak di-refresh di latar belakang).
   - `token.service.ts` me-refresh _on-demand_ sesaat sebelum dipakai (sisa < 2 menit atau sudah lewat) dengan _single-flight lock_ (`inFlight` Map) sehingga panggilan paralel hanya mengirim satu permintaan refresh dan langsung menyimpan `refresh_token` baru ke database.
5. Info akun dibaca lewat `GET /v2/user/info/?fields=open_id,username,display_name`.

Scope yang diminta: `user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`, `video.publish`, `video.upload`.

## Cara membuat app di TikTok for Developers (sekali, oleh pemilik akun)

1. Buka `developers.tiktok.com` → **Manage Apps** → **Create App** (platform **Web**).
2. Tambahkan produk **Login Kit** dan **Content Posting API** (aktifkan **Direct Post** dan **Upload**).
3. Di pengaturan **Login Kit** → **Web Redirect URI**, daftarkan: `https://social.najworks.com/oauth/tiktok/callback` (harus persis sama dengan `PUBLIC_BASE_URL` + `/oauth/tiktok/callback`).
4. Salin **Client Key** dan **Client Secret** ke `.env` (`TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`) beserta `PUBLIC_BASE_URL`. Jangan kirim rahasia lewat chat.
5. **Sandbox & Audit App:**
   - Sebelum app lolos audit resmi TikTok, app berstatus _unaudited_ hanya dapat memposting melalui Direct Post dengan `privacy_level: "SELF_ONLY"` pada **akun TikTok yang disetel Private** (maksimal 5 akun unik per 24 jam).
   - Alternatif sebelum audit: gunakan `options.mode = "inbox"` untuk mengirim video ke kotak masuk (_inbox/draft_) aplikasi TikTok pengguna agar bisa dipublikasikan secara manual dari aplikasi.
   - Untuk mempublikasikan posting publik (`PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS`, `FOLLOWER_OF_CREATOR`), ajukan audit app di TikTok Developer Portal sesuai panduan UX dan _Content Sharing Guidelines_ TikTok.

## Publikasi Video (diimplementasikan)

Menggunakan mekanisme **`FILE_UPLOAD`**: unduh video dari URL publik `https://` (maks **200 MB** via `downloadMedia`) → inisialisasi upload → kirim biner via `PUT` berurutan (`Content-Range`) → polling status hingga selesai (`PUBLISH_COMPLETE` atau `SEND_TO_USER_INBOX`).

- Satu video per draft (`media` harus tepat 1 item bertipe `video`).
- Caption / judul: `caption` maksimal **2.200 karakter** (dicek di `validate.ts`).
- Opsi draft (`options`):
  - `options.mode`: `"direct"` (default) atau `"inbox"`.
  - `options.privacy`: `"SELF_ONLY"` (**default kita**, aman untuk app sandbox/belum diaudit), `"PUBLIC_TO_EVERYONE"`, `"MUTUAL_FOLLOW_FRIENDS"`, `"FOLLOWER_OF_CREATOR"`.
  - Opsional boolean (untuk mode `"direct"`): `options.disable_comment`, `options.disable_duet`, `options.disable_stitch`.
- Pada mode `"direct"`, adapter memanggil `POST /v2/post/publish/creator_info/query/` terlebih dahulu untuk memastikan `privacy` yang dipilih diizinkan oleh akun sebelum memulai upload.
- **Chunking (`FILE_UPLOAD`)**: video `<= 64 MB` dikirim dalam 1 chunk (`chunk_size = video_size`); video `> 64 MB` dipecah dengan `chunk_size = 10 MB` (`total_chunk_count = Math.floor(video_size / chunk_size)`) dan sisa byte digabungkan ke chunk terakhir sesuai aturan TikTok (chunk 5–64 MB, chunk terakhir boleh hingga 128 MB).
- Upload `PUT` **tidak pernah di-retry otomatis**. Bila koneksi terputus saat mengunggah atau polling melewati batas waktu, pesan error menyertakan `publish_id` dan meminta memeriksa aplikasi TikTok sebelum mengulang agar tidak terjadi posting ganda.

## Membaca Data & Batasan (diimplementasikan)

- **Profil (`get_profile_stats`):** `GET /v2/user/info/` dengan fields `open_id,username,display_name,follower_count,following_count,video_count`.
- **Daftar Video (`list_posts`):** `POST /v2/video/list/` (maks 20 per halaman, otomatis melakukan paginasi `cursor` jika `limit > 20`).
- **Statistik Video (`get_post_insights`):** `POST /v2/video/query/` dengan `filters.video_ids` → `views`, `likes`, `comments`, `shares`.
- **Komentar (`list_comments`):** ❌ **Tidak tersedia** di TikTok Open / Display API standar → mengembalikan `NOT_IMPLEMENTED`.
- **Hapus Video (`delete_post`):** ❌ **Tidak tersedia** di TikTok Content Posting API → mengembalikan `NOT_IMPLEMENTED`.

## Endpoint yang dipakai

| Tujuan             | Panggilan                                                              |
| ------------------ | ---------------------------------------------------------------------- |
| Otorisasi          | `GET https://www.tiktok.com/v2/auth/authorize/`                        |
| Tukar code/refresh | `POST https://open.tiktokapis.com/v2/oauth/token/`                     |
| Profil             | `GET https://open.tiktokapis.com/v2/user/info/`                        |
| Daftar video       | `POST https://open.tiktokapis.com/v2/video/list/`                      |
| Statistik video    | `POST https://open.tiktokapis.com/v2/video/query/`                     |
| Info kreator       | `POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/` |
| Init direct post   | `POST https://open.tiktokapis.com/v2/post/publish/video/init/`         |
| Init inbox draft   | `POST https://open.tiktokapis.com/v2/post/publish/inbox/video/init/`   |
| Upload biner       | `PUT <upload_url>` (`Content-Range`, tanpa header Authorization)       |
| Cek status         | `POST https://open.tiktokapis.com/v2/post/publish/status/fetch/`       |

## Upgrade Fase 4: Photo Post / Slideshow & Pemantauan Refresh

- **Photo Carousel (`POST /v2/post/publish/content/init/`):** Mendukung 1–35 gambar JPEG/WEBP (`PULL_FROM_URL`, menolak `.png`). Opsi tambahan: `title` (≤ 90 karakter), `photo_cover_index`, `auto_add_music`, `is_aigc`.
- **Masa Aktif Refresh Token:** Menyimpan `refresh_expires_in` ke `accounts.refresh_expires_at` agar `get_token_health` dapat memperingatkan sebelum batas 365 hari habis.
- **Profil:** Mengambil `likes_count` dan mengeksposnya sebagai `totalLikes` pada `get_profile_stats`.

## Hasil uji nyata (menunggu app TikTok)

Belum diuji nyata (menunggu pembuatan & persetujuan app di TikTok Developer Portal):

- [ ] Login OAuth, `user/info`, penyimpanan dan rotasi `refresh_token` pada pemakaian nyata.
- [ ] Baca profil (`get_profile_stats`), daftar video (`list_posts`), dan statistik video (`get_post_insights`).
- [ ] Publish mode `inbox` (`SEND_TO_USER_INBOX`) di akun uji.
- [ ] Publish mode `direct` (`SELF_ONLY` di akun Private untuk sandbox, lalu `PUBLIC_TO_EVERYONE` setelah audit app).
- [ ] Upload multi-chunk (`> 64 MB`) dengan `Content-Range` pada endpoint `open-upload.tiktokapis.com`.
