# Deploy

## Status di server ini

- PM2 `social-mcp` jalan di `127.0.0.1:8794` (`pm2 save` sudah dijalankan, bertahan saat reboot).
- Cadangan DB harian 03:17 lewat cron ke `~/backups/social-mcp/` (simpan 14 hari, izin 600).
- Belum ada domain/nginx: butuh `sudo` dan DNS (langkah di bawah).

## Rilis (rutin)

```bash
cd ~/social-mcp && git pull origin main
npm ci && npm run check
pm2 restart social-mcp
curl -s localhost:8794/healthz      # harus "ok"
```

Rollback: `git checkout <tag-sebelumnya> && npm ci && npm run build && pm2 restart social-mcp`.
Migrasi hanya maju; cadangkan DB sebelum rilis yang menambah migrasi (`node scripts/backup-db.mjs`).

## Memasang domain (sekali, perlu sudo + DNS)

1. Buat record DNS `social.najworks.com` (A ke IP server, atau CNAME sesuai pola domain lain).
2. `sudo CERTBOT_EMAIL=<email> bash deploy/install-nginx.sh` (memasang konfigurasi nginx, lalu sertifikat TLS).
3. Cek `curl -s https://social.najworks.com/healthz` → `ok`.
4. Di claude.ai tambahkan custom connector dengan URL `https://social.najworks.com/mcp/<MCP_PATH_TOKEN>`.

Nginx hanya meneruskan `/mcp/<token>`, `/oauth/<platform>/callback` dan `/healthz`; semua path lain 404 dan log akses untuk `/mcp/` dan `/oauth/` dimatikan karena URL-nya mengandung token atau kode otorisasi.

## Rahasia

| Rahasia          | Lokasi                    | Cadangan                                                                                                 |
| ---------------- | ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `MCP_PATH_TOKEN` | `.env`                    | Rotasi: ganti nilai, `pm2 restart`, perbarui URL connector                                               |
| `TOKEN_ENC_KEY`  | `.env`                    | **Wajib dicadangkan terpisah dari DB** (password manager). Tanpa kunci ini token di DB tidak bisa dibaca |
| Token GitHub     | `~/.secrets/github-token` | Cabut dan ganti bila bocor                                                                               |

## Pemantauan

`pm2 logs social-mcp`, `pm2 describe social-mcp`, `tail ~/.pm2/logs/social-mcp-backup.log`.

## Mengaktifkan Instagram

1. Buat app Meta sesuai `docs/platforms/instagram.md`, dengan redirect URI `https://<domain>/oauth/instagram/callback`.
2. Isi `.env`: `PUBLIC_BASE_URL` plus pasangan kredensial platform yang dipakai (masing-masing lengkap atau kosong): `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (YouTube), `LINKEDIN_CLIENT_ID`/`LINKEDIN_CLIENT_SECRET`. Cara membuat tiap app: `docs/platforms/`. Daftarkan redirect URI `https://<domain>/oauth/<platform>/callback` di tiap app.
3. `pm2 restart social-mcp --update-env`.
4. Di Claude: panggil `connect_account` (platform `instagram`), buka URL-nya, setujui. Akun muncul di `list_accounts`.
