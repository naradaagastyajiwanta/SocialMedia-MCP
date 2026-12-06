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
| Buat container   | `POST /<IG_ID>/media`                                                                                         |
| Status container | `GET /<container-id>?fields=status_code,status`                                                               |
| Publikasikan     | `POST /<IG_ID>/media_publish` (`creation_id`) — **tidak pernah di-retry**                                     |

## Keputusan desain penting

- **`media_publish` dipanggil tepat sekali.** Bila hasilnya tidak pasti (timeout atau 5xx), pesan error menyebut ID container dan meminta memeriksa akun sebelum mengulang, supaya tidak ada postingan ganda.
- Bila video gagal diproses atau tidak selesai, **tidak ada yang dipublikasikan**; container yang tersisa kedaluwarsa sendiri dalam 24 jam.
- Insights: satu metrik yang tidak didukung menolak seluruh permintaan, jadi bila permintaan gabungan ditolak, adapter mencoba tiap metrik sendiri-sendiri dan mengembalikan yang berhasil.

## Belum terverifikasi dengan akun nyata

Test otomatis memakai fixture berdasarkan dokumentasi, bukan panggilan ke Instagram. Hal yang **harus dicek pada uji pertama dengan akun uji** sebelum dianggap selesai:

- [ ] Nama scope insights (`instagram_business_manage_insights`) dan apakah semua scope di atas diterima.
- [ ] Daftar metrik insights per jenis media (`reach, likes, comments, saved, shares, total_interactions, views`); metrik yang tidak didukung akan dilewati otomatis, tetapi daftar finalnya perlu dipastikan.
- [ ] Bentuk respons penukaran code (flat atau dibungkus `data`); keduanya sudah didukung.
- [ ] Posting foto, carousel campuran, dan Reel sungguhan ke akun uji.
- [ ] Refresh token pada token yang berumur >24 jam.
- [ ] Batas hashtag 30 dan caption 2.200 pada kenyataan.
