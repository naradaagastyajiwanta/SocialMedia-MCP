# LinkedIn

Sumber: dokumentasi resmi LinkedIn "Share on LinkedIn", OAuth 3-legged, UGC Post API dan Assets API (Desember 2026). Kode: `src/platforms/linkedin/`. **Status: kode selesai, diuji hanya terhadap fixture turunan dokumentasi. Uji nyata menunggu app LinkedIn.**

## Ruang lingkup

- **Profil pribadi saja**, produk _Share on LinkedIn_ (`w_member_social`). Posting ke **Company Page** butuh produk _Community Management_ dengan persetujuan LinkedIn: belum dibuat.
- **Tidak ada pembacaan** (profil/post/insight/komentar): data analytics anggota butuh program partner LinkedIn. Adapter sengaja tanpa `read`; tool baca menjawab "tidak didukung" untuk akun LinkedIn.
- Teks, gambar (maks 9, 10 MB per gambar) atau **satu video** (maks 200 MB, unggah satu permintaan). Video tidak bisa dicampur dengan gambar. Video di atas 200 MB butuh unggah multipart: belum dibuat.

## Alur OAuth (diimplementasikan)

1. `connect_account` → `linkedin.com/oauth/v2/authorization`, scope `openid profile w_member_social` (dipisah `%20`).
2. Callback `PUBLIC_BASE_URL/oauth/linkedin/callback`; kode ditukar di `/oauth/v2/accessToken`.
3. ID anggota dari `GET /v2/userinfo` (`sub`); penulis posting = `urn:li:person:<sub>`.
4. Access token berlaku **60 hari**. Refresh token hanya diberikan ke app tertentu; bila ada, disimpan terenkripsi dan dipakai (di latar belakang sebelum 7 hari habis, atau sesaat sebelum dipakai). Bila tidak ada, setelah 60 hari akun harus dihubungkan ulang (`AUTH_EXPIRED`).

## Cara membuat app (sekali, oleh pemilik akun)

1. developer.linkedin.com → Create app (butuh sebuah Company Page sebagai pemilik app; boleh Page kosong).
2. Tab Products: minta **Share on LinkedIn** dan **Sign In with LinkedIn using OpenID Connect** (keduanya self-serve).
3. Tab Auth: tambahkan Authorized redirect URL `https://<domain>/oauth/linkedin/callback`; salin Client ID dan Primary Client Secret ke `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` (+ `PUBLIC_BASE_URL`). Jangan kirim lewat chat.

## Posting (diimplementasikan)

- Teks: `POST /v2/ugcPosts` (`shareMediaCategory: NONE`). Gambar: per gambar `POST /v2/assets?action=registerUpload` → `PUT` byte ke `uploadUrl` → `shareMediaCategory: IMAGE` dengan URN asset. Header `X-Restli-Protocol-Version: 2.0.0`.
- ID posting dari header respons **`x-restli-id`** (bukan body). Tanpa header itu: error jelas "cek profil sebelum mengulang".
- Visibilitas `options.visibility`: `public` (default) atau `connections`.
- Video: `registerUpload` dengan recipe `feedshare-video` → `PUT` byte (header dari respons ikut dikirim) → cek `GET /v2/assets/{id}` tiap 5 detik sampai semua recipe `AVAILABLE` (maks sekitar 3 menit; `CLIENT_ERROR`/`SERVER_ERROR` menghentikan) → `ugcPosts` dengan `shareMediaCategory: VIDEO`. Kalau belum siap dalam batas itu, **tidak ada yang diposting** dan pesannya meminta mencoba lagi.
- Seluruh gambar diunggah **sebelum** posting dibuat; gagal di tengah tidak menghasilkan posting. `POST /ugcPosts` **tidak pernah di-retry**; putus koneksi saat itu dilaporkan "tidak pasti, cek profil".
- LinkedIn menolak konten duplikat (422); pesannya diteruskan apa adanya.

## Hasil uji nyata (6 Des 2026, akun pribadi)

Terbukti dengan akun nyata:

- [x] Login OAuth, `userinfo`, id anggota (`sub`). Token berlaku 60 hari; **tidak ada refresh token** untuk app self-serve, jadi hubungkan ulang tiap ±60 hari.
- [x] `POST /v2/ugcPosts` masih dilayani untuk app baru (tidak perlu pindah ke `rest/posts`). ID posting dari header `x-restli-id` (`urn:li:share:...`).
- [x] Posting teks dengan visibilitas `connections`.
- [x] `DELETE /v2/ugcPosts/{urn}` lewat `delete_post`; coba hapus kedua ditolak oleh server.

- [x] Posting video 15 MB (7 Des 2026): register, `PUT`, status `AVAILABLE`, `ugcPosts` `VIDEO` selesai dalam ±25 detik; ID `urn:li:ugcPost:...`, visibilitas `connections`. Postingan uji dibiarkan tayang atas permintaan pengguna.

Belum diuji nyata:

- [ ] Posting dengan gambar (`assets?action=registerUpload` lalu `PUT`). Downloader media sudah terbukti pada YouTube.
- [ ] Perilaku untuk Company Page (di luar cakupan).

## Migrasi ke Versioned REST API (Fase 4)

- Endpoint utama dimigrasikan ke `https://api.linkedin.com/rest` dengan header wajib `Linkedin-Version: 202611` dan `X-Restli-Protocol-Version: 2.0.0` (endpoint OpenID Connect `GET /v2/userinfo` tetap di `/v2/userinfo`).
- Mendukung: teks, kartu artikel (`options.article_url`, `article_title`, `article_description`), gambar tunggal atau multi-gambar 2–20 (`/rest/images`), video chunked multipart dengan `ETag` + `finalizeUpload` (`/rest/videos`), dan **PDF Document Carousel** (`/rest/documents`, `media.type: "document"`, `options.document_title`).
- Hapus posting memakai `DELETE /rest/posts/{urn}`.

## Hapus posting

Tool `delete_post` (dua langkah, masuk `audit_log`) memanggil `DELETE /rest/posts/{urn}`. Hanya id yang tersimpan di hasil draft yang dipakai, dan formatnya harus `urn:li:share:<angka>` atau `urn:li:ugcPost:<angka>`.
