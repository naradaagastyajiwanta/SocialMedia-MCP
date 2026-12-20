# SOP Pengembangan — SocialMedia-MCP

Dokumen ini adalah aturan kerja repo. Berlaku untuk manusia dan untuk Claude. Kalau aturan di sini bentrok dengan kebiasaan, aturan di sini menang. Kalau aturannya salah, ubah dokumen ini lewat PR, jangan dilanggar diam-diam.

## 1. Prinsip

1. **Aman dulu.** Server ini memegang token akun sosial media dan bisa memposting publik. Postingan publik tidak bisa ditarik kembali dengan bersih. Semua keputusan desain mengalah pada keamanan.
2. **Sederhana dulu.** Tulis kode paling sederhana yang lolos kriteria penerimaan. Abstraksi baru hanya ditambah saat ada dua pemakai nyata, bukan karena "mungkin nanti".
3. **Satu perubahan, satu tujuan.** Satu PR = satu fitur atau satu perbaikan. Refactor dan fitur tidak dicampur.
4. **Bukti, bukan klaim.** Selesai berarti sudah dijalankan dan lolos cek (bagian 10), bukan "seharusnya jalan".
5. **Verifikasi API sebelum menulis adapter.** Syarat dan batas API platform berubah. Baca dokumentasi resmi terbaru, catat di `docs/platforms/<nama>.md`, baru tulis kode.

## 2. Struktur folder (target)

```
src/
  server.ts              # bootstrap HTTP saja, tanpa logika bisnis
  config.ts              # baca dan validasi env, satu-satunya tempat membaca process.env
  context.ts             # satu-satunya tempat menyambung dependensi (DB, repo, service, adapter)
  domain/
    types.ts             # tipe bersama store/service/platform (Account, Draft, ...). Tanpa logika
  mcp/
    server.ts            # buildServer(): daftarkan semua tool
    result.ts            # ok() dan guard(): ubah AppError jadi pesan tool yang terbaca
    tools/               # satu file per kelompok: accounts.ts, drafts.ts, publish.ts, insights.ts
  http/
    app.ts               # createApp(): /healthz dan /mcp/:token (stateless)
    auth.ts              # cek token path (constant-time)
    oauth.ts             # (nanti) route callback OAuth per platform
  services/              # logika bisnis lintas platform
    draft.service.ts     # buat draft + validasi ke semua platform tujuan
    publish.service.ts   # preview, klaim, publish per akun, hasil + audit
    scheduler.ts         # worker postingan terjadwal
    media.service.ts     # unggah media, URL publik sementara, validasi
    oauth.service.ts     # state, PKCE, penyimpanan token, refresh
  platforms/
    types.ts             # kontrak PlatformAdapter
    registry.ts
    instagram/           # index.ts, api.ts (HTTP), schemas.ts (zod respons), mapper.ts
    youtube/
    linkedin/
  store/
    db.ts                # openDb(): buka, aktifkan WAL, jalankan migrasi
    migrate.ts           # penerap migrasi bernomor, tiap file satu transaksi
    migrations/          # 001_init.sql, 002_...sql (hanya maju, tidak diedit)
    accounts.repo.ts
    drafts.repo.ts
    audit.repo.ts
  core/
    crypto.ts            # AES-256-GCM
    errors.ts            # AppError + kode error
    logger.ts            # log terstruktur, redaksi rahasia
    http-client.ts       # fetch + timeout + retry + batas ukuran
test/
  helpers/               # testContext() (DB in-memory + adapter palsu), fakeAdapter()
  unit/                  # logika murni: crypto, config, logger, http-client, migrate
  store/                 # repo terhadap SQLite in-memory
  services/              # logika bisnis dengan adapter palsu
  integration/           # MCP lewat transport in-memory, dan app HTTP di port acak
  contract/              # adapter vs fixture respons API (tanpa jaringan)
  fixtures/<platform>/   # contoh respons API asli (tanpa data pribadi)
docs/
  SOP.md                 # dokumen ini
  platforms/<nama>.md    # syarat, kuota, scope, keanehan API
  adr/NNNN-judul.md      # keputusan arsitektur
```

Struktur ini sudah berlaku sejak **R0**. Folder yang belum ada (mis. `oauth.ts`, `scheduler.ts`, `media.service.ts`) dibuat saat tugasnya dikerjakan, bukan lebih awal.

## 3. Aturan arsitektur

Arah ketergantungan satu arah, tidak boleh melingkar:

```
mcp/tools -> services -> platforms
                 \-> store
        semuanya boleh memakai core
```

- **Tool tipis.** Tool hanya memvalidasi input (zod), memanggil satu service, dan memformat hasil. Dilarang ada logika platform atau SQL di dalam tool.
- **`platforms/` tidak boleh mengimpor `store/` atau `services/`.** Tipe yang dipakai bersama ada di `domain/types.ts`. Adapter menerima token lewat parameter (`PublishInput.accessToken`), bukan mengambilnya sendiri.
- **Adapter terisolasi.** Hanya folder `platforms/<nama>/` yang boleh tahu endpoint, field, dan keanehan platform itu. Kode di luarnya hanya melihat tipe dari `platforms/types.ts`.
- **Repo = satu-satunya pintu ke SQLite.** SQL hanya ada di `store/`. Query selalu berparameter, tidak pernah digabung dengan string.
- **Env hanya dibaca di `config.ts`.** Modul lain menerima konfigurasi lewat import dari `config`, bukan `process.env`.
- **Tanpa state global tersembunyi.** Dependensi dikirim lewat parameter atau dibuat di satu tempat (`mcp/server.ts`). Ini yang membuat unit test mudah.

## 4. Konvensi kode

**TypeScript**

- `strict` selalu aktif. Dilarang `any` dan `as` tanpa komentar alasan. Data dari luar (respons API, input tool, env) berstatus `unknown` sampai divalidasi zod.
- Import ESM memakai akhiran `.js` (aturan NodeNext). Gunakan `import type` untuk tipe.
- Tanpa default export. Satu nama punya satu cara import.

**Penamaan**

- File `kebab-case.ts` untuk kelompok (`publish.service.ts`), folder platform memakai nama platform huruf kecil.
- Fungsi memakai kata kerja (`publishDraft`), tipe memakai kata benda (`Draft`), boolean berawalan `is/has/can`.
- Tool MCP memakai `snake_case` kata kerja_objek: `list_accounts`, `create_draft`.

**Ukuran dan bentuk**

- Fungsi idealnya ≤ 30 baris, file ≤ 200 baris. Kalau melewati, pecah menurut tanggung jawab, bukan menurut jumlah baris.
- Parameter lebih dari tiga → pakai objek bernama.
- Early return, hindari `if` bersarang lebih dari dua tingkat.
- Tidak ada angka atau string ajaib. Beri nama konstanta, simpan di dekat pemakainya.

**Komentar**

- Komentar menjelaskan **kenapa**, bukan **apa**. Keanehan API platform wajib dikomentari dengan tautan ke dokumentasinya.
- Tidak ada kode yang dikomentari dan tidak ada `TODO` tanpa nomor isu.

**Dependensi**

- Tambah paket hanya bila menghemat banyak kode atau menyangkut keamanan. Catat alasannya di PR. Pakai `fetch` bawaan Node dan `node:sqlite` bawaan sebelum mencari paket.

## 5. Penanganan error dan logging

- Satu kelas `AppError` dengan `code` (`AUTH_EXPIRED`, `RATE_LIMITED`, `INVALID_INPUT`, `PLATFORM_REJECTED`, `NOT_IMPLEMENTED`, ...) dan `message` yang aman ditampilkan ke pengguna.
- Adapter menerjemahkan error platform ke `AppError`. Detail mentah masuk log, bukan ke pesan pengguna.
- Tool mengembalikan `isError: true` dengan pesan yang bisa ditindaklanjuti ("Token Instagram kedaluwarsa, hubungkan ulang akun"), bukan stack trace.
- **Panggilan jaringan wajib:** timeout (default 15 dtk), batas ukuran respons, dan retry dengan backoff **hanya** untuk operasi yang aman diulang (GET). Operasi publish **tidak pernah** di-retry otomatis, supaya tidak ada postingan ganda. Pakai idempotency key atau cek status lebih dulu bila platform mendukung.
- Log terstruktur (JSON satu baris). Dilarang `console.log` di luar `logger`. Logger meredaksi kunci `token`, `secret`, `authorization`, `code`.

## 6. Keamanan (wajib)

| Aturan                       | Cara                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Token tidak pernah keluar    | Tidak ada tool yang mengembalikan token. Tersimpan terenkripsi AES-256-GCM. Tidak masuk log.                      |
| Rahasia tidak masuk git      | `.env`, `*.db`, `media/` ada di `.gitignore`. Cek `git diff --cached` sebelum commit.                             |
| Aksi publik butuh konfirmasi | `publish_draft` dua langkah (`confirm=false` lalu `true`). Hal yang sama untuk `delete_post` dan `reply_comment`. |
| Semua aksi tulis dicatat     | Tulis ke `audit_log`: kapan, apa, akun mana, hasil. Tanpa isi rahasia.                                            |
| URL media divalidasi         | Hanya `https`, tolak alamat privat/loopback (cegah SSRF), batasi tipe dan ukuran.                                 |
| OAuth aman                   | Parameter `state` acak sekali pakai, PKCE bila didukung, scope seminimal mungkin.                                 |
| Akses minimum                | Token GitHub per repo, scope platform secukupnya, pisahkan app development dan production.                        |
| Rahasia bocor = cabut        | Token yang tampil di chat, log, atau commit dianggap bocor dan segera dicabut.                                    |

## 7. Pengujian

Piramida: banyak unit, sedang contract, sangat sedikit end-to-end.

- **Unit** (`test/unit`): logika murni seperti crypto, mapper, validasi, perhitungan jadwal. Cepat dan tanpa jaringan.
- **Contract** (`test/contract`): adapter dijalankan terhadap fixture respons API, dengan `fetch` di-mock. Satu fixture sukses dan minimal satu fixture gagal (token kedaluwarsa, rate limit, ditolak platform) per operasi.
- **Smoke** (manual, di akun uji): hanya sebelum rilis, dan hanya ke akun uji milik sendiri. **Tidak pernah memposting ke akun produksi dari test otomatis.**
- Bug = tulis test yang gagal dulu, baru perbaiki.
- Fixture diambil dari respons asli dan dibersihkan dari data pribadi.

## 8. Git

**Branch.** `main` selalu bisa dijalankan. Kerja di branch pendek (maks. beberapa hari): `feat/instagram-oauth`, `fix/youtube-quota`, `refactor/split-tools`, `docs/sop`, `chore/ci`.

**Commit.** Conventional Commits, kalimat perintah, huruf kecil, ≤ 72 karakter:
`feat(instagram): add oauth callback`, `fix(store): reject duplicate account`, `test(crypto): cover tampered ciphertext`.
Tipe: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `perf`, `ci`. Badan commit menjelaskan **kenapa**. Satu commit = satu perubahan logis yang lolos `npm run check`.

**Identitas commit.** Pakai alamat noreply GitHub, bukan email pribadi.

**Pull request.** Kecil (idealnya < 400 baris diff), deskripsi berisi: tujuan, cara menguji, dampak keamanan, dan risiko. Squash merge ke `main`. Rilis diberi tag `vMAJOR.MINOR.PATCH` (SemVer).

**Dilarang:** push langsung ke `main` untuk perubahan kode setelah CI ada, `--force` ke `main`, commit file rahasia, dan commit besar campur-aduk.

### Aturan `.gitignore`

`.gitignore` adalah garis pertahanan pertama untuk rahasia. Aturannya:

- **Kelompok tetap.** Rahasia, data runtime, build, log, proses, editor/OS, dan pengaturan lokal Claude. Setiap kelompok diberi judul di file.
- **Pola `.env*` diblokir, `.env.example` dikecualikan.** `.env.example` wajib selalu terlacak dan sinkron dengan `config.ts`.
- **Hindari pola terlalu lebar** seperti `*secret*`. Pola itu ikut menyaring file sah dan membuat orang terbiasa memaksa `git add -f`. Gunakan pola spesifik: `client_secret*.json`, `*.pem`, `*.key`.
- **Data runtime tidak pernah masuk git:** `*.db`, `*.db-*` (WAL), `media/`, `backups/`. Isinya token terenkripsi dan data pengguna.
- **Fixture test tetap dilacak** (`test/fixtures/`), tetapi harus sudah dibersihkan dari data pribadi dan token.
- **`.gitignore` tidak menghapus file yang sudah terlanjur dilacak.** Jalankan `git ls-files -ci --exclude-standard` (harus kosong). Kalau tidak kosong: `git rm --cached <file>`.
- **Jangan paksa dengan `git add -f`** untuk menyiasati ignore. Kalau sebuah file sah tertahan, perbaiki polanya.
- **Rahasia yang sudah masuk commit tidak cukup dihapus di commit berikutnya.** Anggap bocor: cabut/rotasi dulu, baru bersihkan riwayat.
- **Sebelum commit:** `git status` lalu `git diff --cached --name-only` dan baca daftarnya. Satu kali cek menghemat insiden.
- **Uji aturan baru** dengan `git check-ignore -v <path>` untuk file yang harus diabaikan dan yang harus terlacak.

## 9. Alur mengerjakan satu fitur

1. **Pahami.** Tulis kriteria penerimaan dalam 3–5 poin yang bisa diuji. Kalau tidak jelas, tanya dulu.
2. **Riset.** Baca dokumentasi resmi platform, catat syarat dan batas di `docs/platforms/`. Untuk keputusan desain yang berpengaruh panjang, tulis ADR singkat.
3. **Rancang kecil.** Tentukan file mana yang berubah dan kontrak tipenya (antarmuka dulu, isi belakangan).
4. **Branch** dari `main` terbaru.
5. **Tulis test** untuk perilaku yang diinginkan, jalankan, pastikan gagal.
6. **Implementasi** sampai test lolos. Commit kecil dan sering.
7. **Rapikan.** Hapus kode mati, periksa ukuran fungsi dan nama, pastikan tidak ada `any` atau log berisi rahasia.
8. **Cek penuh:** `npm run check` (typecheck + lint + format + test + build). CI menjalankan perintah yang sama.
9. **Uji nyata** bila menyentuh platform: jalankan di akun uji dan catat hasilnya di PR.
10. **PR**, tinjau diff sendiri dulu, lalu squash merge.
11. **Perbarui dokumen** yang terdampak (README, `docs/platforms`, SOP).

## 10. Definition of Done

Sebuah tugas selesai bila **semua** ini benar:

- [ ] Kriteria penerimaan terpenuhi dan terbukti (test atau uji nyata).
- [ ] `npm run check` lolos tanpa peringatan baru.
- [ ] Ada test untuk perilaku baru, termasuk jalur gagal.
- [ ] Tidak ada rahasia di diff, log, atau pesan error.
- [ ] Aksi tulis memakai konfirmasi dan tercatat di audit log.
- [ ] Error punya pesan yang bisa ditindaklanjuti.
- [ ] Dokumen terkait diperbarui.
- [ ] Commit rapi dan sesuai konvensi.

## 11. Resep

### Menambah platform baru

1. Tulis `docs/platforms/<nama>.md`: scope, kuota, syarat review, jenis media, batas caption.
2. Buat `src/platforms/<nama>/` dengan `api.ts`, `schemas.ts`, `mapper.ts`, `index.ts` (implementasi `PlatformAdapter`).
3. Daftarkan di `registry.ts`.
4. Tambah fixture dan contract test.
5. Tambah route OAuth di `http/oauth.ts` dan scope minimum.
6. Uji di akun uji, lalu PR.

### Menambah tool MCP baru

1. Tentukan: baca atau tulis. Tool tulis wajib punya `confirm` dan masuk audit.
2. Skema zod untuk input, beri `description` yang jelas untuk model.
3. Beri anotasi (`readOnlyHint` / `destructiveHint`).
4. Tool memanggil service, bukan adapter atau repo langsung.
5. Tambah test dan daftarkan di `mcp/server.ts`.

### Mengubah skema database

1. Tambah file migrasi baru bernomor di `store/migrations/`. File lama tidak pernah diedit.
2. Migrasi harus aman dijalankan pada data yang sudah ada.
3. Cadangkan DB sebelum menerapkan di server.

## 12. Operasi dan rilis

- Konfigurasi lewat `.env` (contoh di `.env.example`, harus selalu sinkron dengan `config.ts`).
- Jalan di PM2 dengan nama `social-mcp`, dengar di `127.0.0.1:8794`, di belakang nginx dan Cloudflare.
- Endpoint `/healthz` untuk pemantauan.
- Cadangan `social.db` terjadwal harian dan dienkripsi. `TOKEN_ENC_KEY` dicadangkan terpisah dari DB. Tanpa kuncinya, token di DB tidak bisa dibaca.
- Rilis: merge ke `main` → `npm ci && npm run build` → `pm2 restart social-mcp` → cek `/healthz` → uji satu tool baca. Rollback: checkout tag sebelumnya, build, restart.
- Rotasi: token path MCP dan token GitHub dirotasi berkala dan segera bila bocor.

## 13. Roadmap terperinci

Setiap tugas punya kriteria penerimaan (KP). Urutan = prioritas.

**R0 — Pondasi kode (1 PR) — SELESAI**

- Pindah ke struktur folder bagian 2, pecah `tools.ts` dan `db.ts`, tambah `core/errors`, `core/logger`, `core/http-client`.
- Sistem migrasi SQL bernomor menggantikan `CREATE TABLE IF NOT EXISTS`.
- Skrip `typecheck`, `test`, `check`. Konfigurasi lint dan format. CI GitHub Actions menjalankan `check` pada tiap PR.
- KP: perilaku 4 tool yang ada tidak berubah, test lama lolos, CI hijau.
- Catatan hasil: dua celah posting ganda ikut ditutup. `publish_draft` ulang setelah gagal sebagian melewati akun yang sudah berhasil, dan klaim status `publishing` bersifat atomik sehingga dua panggilan bersamaan tidak bisa sama-sama jalan.

**R1 — Deploy kerangka**

- PM2 + nginx + Cloudflare + domain, `/healthz`, rotasi token path, cadangan DB.
- KP: Claude bisa memanggil `list_accounts` lewat HTTPS dari claude.ai.

**I1 — Instagram: hubungkan akun — SELESAI, teruji nyata (6 Des 2026)**

- Alur OAuth Meta (state, token jangka panjang, refresh terjadwal), simpan akun Instagram Business.
- KP: `list_accounts` menampilkan akun IG dengan tanggal kedaluwarsa. Token kedaluwarsa menghasilkan pesan "hubungkan ulang".

**I2 — Instagram: baca data — SELESAI, teruji nyata (6 Des 2026)**

- `get_profile_stats`, `list_posts`, `get_post_insights`, `list_comments`.
- KP: angka cocok dengan aplikasi Instagram pada akun uji. Rate limit ditangani dengan pesan jelas.

**I3 — Instagram: posting — SELESAI untuk gambar tunggal, teruji nyata; carousel dan Reel belum diuji nyata**

- Foto tunggal, carousel, lalu Reels, lewat alur container-lalu-publish. `media.service` menyediakan URL publik sementara. Validasi rasio, ukuran, dan panjang caption saat `create_draft`.
- KP: satu posting nyata ke akun uji lewat `publish_draft` dengan konfirmasi. Tidak ada posting ganda saat dipanggil ulang.

**S1 — Penjadwalan**

- `schedule_post`, `cancel_scheduled`, `list_scheduled`, worker PM2 terpisah, status `publishing` dengan penguncian agar tidak diproses dua kali.
- KP: posting terjadwal terbit sekali pada waktunya, bertahan saat server restart.

**Y1 — YouTube: SELESAI, teruji nyata (6 Des 2026).** OAuth Google (refresh on-demand), baca channel/video/komentar, upload resumable (default private), penanganan kuota. Belum: YouTube Analytics API. KP: video terunggah ke channel uji dan statusnya terbaca. Hapus video lewat `delete_post`. Detail dan temuan uji nyata: `docs/platforms/youtube.md`.

**L1 — LinkedIn: SELESAI untuk teks, teruji nyata (6 Des 2026); gambar belum diuji nyata.** OAuth, posting teks/gambar ke profil pribadi. Belum: video, Company Page (butuh persetujuan produk), pembacaan. KP: posting nyata ke akun uji. Hapus posting lewat `delete_post`. Detail dan temuan uji nyata: `docs/platforms/linkedin.md`.

**F1 — Facebook Page dan Threads:**

- **Facebook Page:** kode selesai dan teruji terhadap fixture (OAuth Facebook Login dengan Page Access Token tanpa kedaluwarsa terjadwal, baca profil/post/insights/komentar, publish teks/tautan/foto tunggal/multi-foto/video feed/Reels, dan hapus post). Uji nyata menunggu konfigurasi Facebook Login pada Meta App (`docs/platforms/facebook.md`).
- **Threads:** memakai ulang app Meta dan service OAuth yang sama (belum dikerjakan).

- **T1 — TikTok, Threads, Bluesky & X:**
  - **TikTok:** OAuth rotasi refresh token (`refreshExpiresAt`), baca profil (`totalLikes`)/video/statistik, upload video `FILE_UPLOAD` (`direct` & `inbox`) dan Photo Carousel (`PULL_FROM_URL`, JPEG/WEBP).
  - **Threads:** adapter lengkap di `src/platforms/threads/` (OAuth `th_exchange_token`/`th_refresh_token`, text/image/video/carousel, replies, moderation, insights, delete).
  - **Bluesky:** adapter AT Protocol di `src/platforms/bluesky/` (`connect_bluesky` app password, facets UTF-8, text/images/link, thread replies, delete).
  - **X:** setelah keputusan biaya API X.

**P1 — Penyempurnaan (selesai):** `get_best_times`, `capture_post_snapshot`, `get_cross_platform_summary`, `list_unanswered_comments`, `get_token_health`, `list_audit_log`, `set_account_preset`, scheduler (`S1`) + media retention extension, confirmation token server-side, async publish jobs, web upload UI (`GET /upload/:token`), serta MCP Resources/Prompts/`structuredContent`.

## 14. Keputusan arsitektur (ADR)

Setiap keputusan yang mahal diubah nanti ditulis di `docs/adr/NNNN-judul.md` dengan format: **Konteks → Keputusan → Alternatif → Konsekuensi**. Contoh yang perlu ditulis lebih awal: transport MCP tanpa sesi (stateless), SQLite bawaan Node vs Postgres, penyimpanan media sementara, pemisahan worker dari server HTTP.

## Pelajaran dari uji nyata (6 Des 2026)

Test berbasis fixture dari dokumentasi menangkap logika kita, bukan kenyataan platform. Uji nyata pertama menemukan enam masalah yang tidak mungkin terlihat dari fixture: pemisah scope OAuth (`+` vs `%20`), scope komentar YouTube, bug lookup DNS di Node 24, daftar `permissions` yang bukan string, id 17 digit yang dibulatkan `JSON.parse`, dan kontainer gambar Instagram yang harus ditunggu. Aturan turunannya:

- Adapter baru tidak dianggap selesai sampai satu alur nyata (login, baca, posting, hapus bila ada) lolos pada akun uji. Fixture baru ditambahkan dari bentuk respons nyata (tanpa nilai rahasia).
- Pesan error untuk respons yang tak terduga menyebut **struktur** respons (nama field dan tipe, tanpa nilai) lewat `describeShape`, supaya bisa dilaporkan tanpa membocorkan token.
- Semua id dari platform diperlakukan sebagai string; integer 16+ digit dikutip sebelum `JSON.parse`.
