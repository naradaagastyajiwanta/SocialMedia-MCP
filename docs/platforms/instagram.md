# Instagram

Sumber: dokumentasi resmi "Instagram Platform" (developers.facebook.com/documentation/instagram-platform), dibaca saat membuat adapter (Desember 2026). Versi Graph API yang dipakai: `v27.0` (konstanta `API_VERSION` di `src/platforms/instagram/api.ts`).

## Jalur yang dipilih: Instagram API with Instagram Login

- **Tidak butuh Facebook Page.** Cukup akun Instagram **Professional** (Business atau Creator).
- Host: `graph.instagram.com`. OAuth: `www.instagram.com/oauth/authorize` dan `api.instagram.com/oauth/access_token`.
- Alternatif (Facebook Login for Business) lebih rumit dan baru dipertimbangkan bila perlu fitur yang hanya ada di sana.

## Alur OAuth (diimplementasikan)

1. `connect_account` membuat `state` acak sekali pakai (10 menit) dan mengembalikan URL otorisasi.
2. Pemilik akun menyetujui; Instagram mengarahkan ke `PUBLIC_BASE_URL/oauth/instagram/callback?code=...&state=...`.
3. Server menukar `code` (berlaku 1 jam, sekali pakai) menjadi token jangka pendek, lalu token **jangka panjang (60 hari)**, lalu membaca `/me`.
4. Token disimpan terenkripsi. Token di-refresh otomatis saat tersisa kurang dari 7 hari (pemeriksaan tiap 6 jam). Refresh hanya berhasil bila token sudah berumur minimal 24 jam dan belum kedaluwarsa.
5. Token yang sudah kedaluwarsa tidak bisa di-refresh: akun harus dihubungkan ulang (`connect_account`).

Scope yang diminta: `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments`, `instagram_business_manage_insights`.

## Cara membuat app (sekali, oleh pemilik akun)

1. developers.facebook.com → My Apps → Create App → tipe **Business**.
2. Tambah produk **Instagram** → _API setup with Instagram login_.
3. Di _Business login settings_ isi **OAuth redirect URI**: `https://<domain>/oauth/instagram/callback` (harus persis sama dengan `PUBLIC_BASE_URL` + path itu).
4. Salin **Instagram App ID** dan **Instagram App secret** ke `.env` (`INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`) beserta `PUBLIC_BASE_URL`. Jangan kirim lewat chat.
5. Selama app berstatus _Development_, hanya akun yang punya peran di app (admin/developer/tester Instagram) yang bisa terhubung. Itu cukup untuk akun sendiri. Mode _Live_ dan App Review hanya perlu bila melayani akun orang lain.
6. Akun Instagram harus bertipe Professional dan menerima undangan tester (Instagram → Settings → Apps and websites → Tester invites).

## Batas dan aturan (dari dokumentasi)

| Hal                     | Nilai                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| Batas posting lewat API | 100 per 24 jam bergerak (carousel dihitung 1). Cek: `GET /<IG_ID>/content_publishing_limit` |
| Item carousel           | 2–10                                                                                        |
| Caption                 | 2.200 karakter (dicek di `validate.ts`)                                                     |
| Hashtag                 | 30 (dicek di `validate.ts`)                                                                 |
| Media                   | harus URL **https publik** yang bisa diunduh Instagram                                      |
| Video                   | diproses asinkron; polling status container maksimal 1×/menit selama ≤5 menit               |
| Container               | kedaluwarsa setelah 24 jam bila tidak dipublikasikan                                        |
| Video tunggal           | dipublikasikan sebagai **Reel** (`media_type=REELS`)                                        |

## Endpoint yang dipakai

| Tujuan           | Panggilan                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| Tukar code       | `POST api.instagram.com/oauth/access_token`                                                                   |
| Token panjang    | `GET graph.instagram.com/access_token?grant_type=ig_exchange_token`                                           |
| Refresh          | `GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token`                                    |
| Profil           | `GET /me?fields=user_id,username,name,account_type,followers_count,follows_count,media_count`                 |
| Daftar posting   | `GET /me/media?fields=id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count` |
| Insights         | `GET /<media-id>/insights?metric=...`                                                                         |
| Komentar         | `GET /<media-id>/comments?fields=id,text,timestamp,username`                                                  |
| Buat komentar    | `POST /<media-id>/comments` (`message`) — **tidak pernah di-retry**                                           |
| Balas komentar   | `POST /<comment-id>/replies` (`message`) — **tidak pernah di-retry**                                          |
| Buat container   | `POST /<IG_ID>/media`                                                                                         |
| Status container | `GET /<container-id>?fields=status_code,status`                                                               |
| Publikasikan     | `POST /<IG_ID>/media_publish` (`creation_id`) — **tidak pernah di-retry**                                     |

## Keputusan desain penting

- **`media_publish` dipanggil tepat sekali.** Bila hasilnya tidak pasti (timeout atau 5xx), pesan error menyebut ID container dan meminta memeriksa akun sebelum mengulang, supaya tidak ada postingan ganda.
- Bila video gagal diproses atau tidak selesai, **tidak ada yang dipublikasikan**; container yang tersisa kedaluwarsa sendiri dalam 24 jam.
- Insights: satu metrik yang tidak didukung menolak seluruh permintaan, jadi bila permintaan gabungan ditolak, adapter mencoba tiap metrik sendiri-sendiri dan mengembalikan yang berhasil. Untuk Reels, `get_post_insights` dan `get_video_retention` turut mengambil `ig_reels_avg_watch_time`, `ig_reels_video_view_total_time`, dan `reels_skip_rate` (3 detik pertama). Meta Graph API resmi tidak mengekspos kurva retensi detik-per-detik (hanya tersedia di UI aplikasi Instagram).

## Hasil uji nyata (6 Des 2026, akun Creator)

Terbukti dengan akun nyata:

- [x] Login OAuth, tukar code, token panjang (60 hari), `/me`. Scope yang diminta diterima semua.
- [x] Bentuk respons tukar code **sebenarnya**: objek datar `{access_token, user_id: number, permissions: [string, ...]}`. `permissions` adalah **daftar**, dan `user_id` 17 digit datang sebagai **angka** sehingga `JSON.parse` bisa membulatkannya. Klien HTTP kini mengutip integer 16+ digit sebelum parse.
- [x] Profil, daftar posting, insight per posting (reach, likes, comments, saved, shares, total_interactions, views), komentar (kosong tanpa error).
- [x] Posting satu gambar: **semua container harus `FINISHED` sebelum `media_publish`**, juga untuk gambar. Tanpa menunggu, hasilnya "Media ID is not available". Gambar dipoll tiap 3 dtk (maks 10x), video tiap menit (maks 5x).
- [x] Tidak ada API hapus posting Instagram: posting uji harus dihapus manual.
- [x] Akun harus punya peran Instagram Tester selama app berstatus Development; redirect URI didaftarkan di _Business login settings_.

Belum diuji nyata:

- [ ] Carousel campuran dan Reel.
- [ ] Refresh token pada token yang berumur >24 jam.
- [ ] Batas hashtag 30 dan caption 2.200 pada kenyataan.
- [ ] Insights untuk jenis media selain feed (Reels, Stories).
- [ ] Posting komentar (`create_comment`) dan balas komentar (`reply_comment`).
