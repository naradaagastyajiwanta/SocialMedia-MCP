# Meta Threads

Sumber: dokumentasi resmi Meta Threads API (`graph.threads.net`, Desember 2026). Kode: `src/platforms/threads/`.

## Alur OAuth

1. `connect_account(platform="threads")` → `https://threads.net/oauth/authorize` dengan `state` sekali pakai.
2. Callback `PUBLIC_BASE_URL/oauth/threads/callback` → tukar code (`POST https://graph.threads.net/oauth/access_token`) → tukar token jangka panjang 60 hari (`GET https://graph.threads.net/access_token?grant_type=th_exchange_token`).
3. Refresh token dilakukan proaktif saat tersisa < 7 hari lewat `GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token`.

Scope: `threads_basic`, `threads_content_publish`, `threads_manage_replies`, `threads_read_replies`, `threads_manage_insights`, `threads_delete`.

## Batas & Opsi

- Teks maks 500 karakter; 0 media (TEXT), 1 gambar (IMAGE), 1 video (VIDEO), atau 2–20 item campuran (CAROUSEL).
- Opsi: `reply_control` (`everyone` | `accounts_you_follow` | `mentioned_only`), `alt_text`, `link_attachment`.
- Publish dua langkah (`POST /v1.0/{userId}/threads` → polling status → `POST /v1.0/{userId}/threads_publish`, tanpa auto-retry).
- Mendukung baca profil/post/insights/account insights/replies, buat/balas/hide/hapus reply, dan hapus post.
