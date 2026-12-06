# SocialMedia-MCP — petunjuk untuk Claude

Baca `docs/SOP.md` sebelum mengubah kode. Ringkasan aturan yang paling sering dilanggar:

- Tool MCP tipis: validasi zod → panggil service → format hasil. Tanpa SQL atau logika platform di tool.
- Hanya `platforms/<nama>/` yang boleh tahu detail API platform. Verifikasi dokumentasi resmi terbaru dulu, catat di `docs/platforms/`.
- Token tidak pernah dikembalikan, dicatat di log, atau dimasukkan ke git. `process.env` hanya dibaca di `src/config.ts`.
- Aksi publik (publish, delete, reply) selalu dua langkah dengan `confirm` dan masuk `audit_log`. Jangan pernah retry otomatis operasi publish.
- Jangan memposting ke akun produksi dari test atau eksperimen. Pakai akun uji.
- Tanpa `any`. Data luar adalah `unknown` sampai divalidasi.
- Satu PR satu tujuan. Commit memakai Conventional Commits dan identitas noreply.
- Selesai = `npm run check` lolos dan ada bukti (test atau uji nyata).
- Push ke GitHub hanya atas permintaan pengguna.

Perintah: `npm run check` (typecheck + lint + format + test + build), `npm run format`, `npm run dev`, `npm start`.

Lint menegakkan sebagian aturan ini: tanpa `any`, tanpa `console.log`, `process.env` hanya di `src/config.ts`. Jangan dimatikan dengan komentar disable tanpa alasan.
