# Bluesky (AT Protocol)

Sumber: dokumentasi resmi AT Protocol / Bluesky (`atproto.com`, `docs.bsky.app`, Desember 2026). Kode: `src/platforms/bluesky/`.

## Autentikasi

- Tidak memerlukan kredensial app di `.env`. Gunakan tool `connect_bluesky` dengan handle/email, **App Password**, dan opsional `service_url` PDS (default `https://bsky.social`, wajib HTTPS publik).
- App Password **tidak pernah disimpan** atau dicatat di log: server memanggil `com.atproto.server.createSession` dan hanya menyimpan `accessJwt` serta `refreshJwt` terenkripsi AES-256-GCM.
- Refresh token dilakukan on-demand via `com.atproto.server.refreshSession` memakai Bearer `refreshJwt`.

## Batas & Kemampuan

- Teks maks **300 grapheme** (`Intl.Segmenter`); otomatis menambahkan richtext facets untuk URL (`https://...`) dan `#hashtag` berdasarkan byte offset UTF-8.
- Media: 0–4 gambar (maks 2 MB/gambar via `uploadBlob`), atau kartu tautan eksternal (`options.link` tanpa gambar).
- Opsi: `langs` (`string[]`), `alt_texts` (`string[]`), `link`, `link_title`, `link_description`.
- Mendukung baca profil/feed/insights/thread replies, buat & balas komentar (`root` + `parent` strongRefs), serta hapus post (`deleteRecord`).
