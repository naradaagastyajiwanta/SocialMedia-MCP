# ADR 0001: MCP stateless di atas HTTP, dependensi disambung eksplisit

Status: diterima (R0)

## Konteks

Server dipakai sebagai custom connector dari claude.ai lewat HTTPS. Tool-nya bergantung pada database dan adapter platform, dan harus bisa diuji tanpa jaringan.

## Keputusan

1. **Stateless.** Setiap request HTTP membuat `McpServer` dan transport baru. Tidak ada sesi di memori.
2. **Penyambungan eksplisit.** `createContext()` adalah satu-satunya tempat DB, repo, service, dan adapter dirakit. Tool menerima konteks sebagai parameter. Tidak ada singleton atau import global yang membaca env.
3. **Auth lewat token rahasia di path** (`/mcp/<token>`), dibandingkan secara constant-time, sama dengan MCP lain di server ini.

## Alternatif

- Sesi stateful (`Mcp-Session-Id`): perlu penyimpanan sesi dan pembersihan, tanpa manfaat karena tool tidak menyimpan state per sesi.
- DI container: berlebihan untuk satu file perakitan.
- OAuth penuh untuk MCP: lebih kuat tetapi jauh lebih rumit. Dipertimbangkan ulang bila server dibuka untuk banyak pengguna.

## Konsekuensi

- Test membuat konteks dengan DB `:memory:` dan adapter palsu, cepat dan terisolasi.
- Server bisa direstart kapan saja tanpa memutus "sesi".
- Token di URL berarti URL harus diperlakukan sebagai rahasia: jangan masuk log akses nginx yang dibagikan, dan rotasi bila bocor.
- Tool yang butuh push dari server ke klien (streaming panjang) tidak didukung oleh pola ini.
