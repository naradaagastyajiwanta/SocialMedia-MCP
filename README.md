# SocialMedia-MCP

[![CI](https://github.com/naradaagastyajiwanta/SocialMedia-MCP/actions/workflows/ci.yml/badge.svg)](https://github.com/naradaagastyajiwanta/SocialMedia-MCP/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D24-339933)
![TypeScript](https://img.shields.io/badge/typescript-strict-3178c6)
![Docker](https://img.shields.io/badge/docker-ready-2496ed)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A **self-hosted [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server** that lets AI assistants (Claude.ai, Claude Code, Cursor, Windsurf, and any Streamable HTTP MCP client) manage your social media accounts — read analytics, draft posts, upload local videos/images temporarily, and publish or delete content across **Instagram, Facebook Pages, YouTube, LinkedIn, and TikTok**.

> **Safety by design:** Nothing goes public or gets deleted without an explicit two-step preview and confirmation. OAuth tokens are encrypted at rest with AES-256-GCM inside a local SQLite database — zero external database or third-party SaaS required.

---

## Contents

- [Why SocialMedia-MCP?](#why-socialmedia-mcp)
- [What You Can Ask Your AI](#what-you-can-ask-your-ai)
- [Platform Support](#platform-support)
- [Quick Start](#quick-start)
  - [Option A: Interactive Setup (Node.js 24+)](#option-a-interactive-setup-nodejs-24)
  - [Option B: Docker Compose (No Node 24 Required)](#option-b-docker-compose-no-node-24-required)
  - [Option C: 60-Second Local HTTPS Trial (No VPS or Nginx)](#option-c-60-second-local-https-trial-no-vps-or-nginx)
- [Connect to Your MCP Client](#connect-to-your-mcp-client)
- [Connecting Social Accounts (OAuth)](#connecting-social-accounts-oauth)
- [Uploading Local Videos & Images](#uploading-local-videos--images)
- [Tools Reference](#tools-reference)
- [Configuration Reference](#configuration-reference)
- [Security Model](#security-model)
- [Architecture & Development](#architecture--development)
- [Troubleshooting & FAQ](#troubleshooting--faq)
- [Contributing & License](#contributing--license)

---

## Why SocialMedia-MCP?

- **Two-step confirmation on every public/destructive action:** `publish_draft`, `delete_post`, and `disconnect_account` require a preview call (`confirm=false`) before execution (`confirm=true`).
- **Zero duplicate posts:** Publishing claims the draft atomically in SQLite, never retries non-idempotent `POST`/`PUT` requests, and skips accounts that already succeeded when retrying a partial multi-account failure.
- **Zero-dependency persistence:** Uses Node 24's built-in `node:sqlite` (WAL mode + forward-only migrations) with AES-256-GCM encrypted tokens.
- **Built-in temporary media hosting:** Upload a local `.mp4`, `.mov`, `.jpg`, or `.png` via a single-use `PUT` link (`request_upload`) so social APIs can fetch it over HTTPS, then auto-purge after retention expires.
- **Stateless Streamable HTTP:** Restarts never break active client sessions, and any single node behind a reverse proxy works out of the box.

---

## What You Can Ask Your AI

Once connected, prompt naturally:

- _"List my connected accounts and check if any OAuth tokens are expiring soon."_
- _"Pull my last 10 Instagram posts, check their insights, and summarize which topics performed best."_
- _"Upload `/path/to/demo.mp4` and create a draft for both my YouTube channel (private, not made for kids) and my LinkedIn profile. Show me the preview before publishing."_
- _"Publish that draft now."_ (After you review and approve the preview.)
- _"Delete the test post from that draft on Facebook."_

---

## Platform Support

| Capability              | Instagram                     | Facebook (Page)                     | YouTube              | LinkedIn (Profile)         | TikTok                                       |
| ----------------------- | ----------------------------- | ----------------------------------- | -------------------- | -------------------------- | -------------------------------------------- |
| Connect (OAuth)         | ✅                            | ✅ (supports multi-Page)            | ✅                   | ✅                         | ⚠️                                           |
| Profile, posts, metrics | ✅                            | ✅                                  | ✅                   | ❌ not offered by API      | ⚠️                                           |
| Comments                | ✅                            | ✅                                  | ✅                   | ❌                         | ❌ not offered by API                        |
| Publish                 | ✅ image · ⚠️ carousel, Reels | ✅ text · ⚠️ photo(s), video, Reels | ✅ video (resumable) | ✅ text, video · ⚠️ images | ⚠️ video (`direct` or `inbox`)               |
| Delete                  | ❌ not offered by API         | ✅                                  | ✅                   | ✅                         | ❌ not offered by API                        |
| Token lifetime          | 60 days (auto-refreshed)      | Non-expiring Page token             | Refreshed on demand  | 60 days (reconnect after)  | 24h access / 365d rotating refresh on demand |

✅ Verified end-to-end against live accounts · ⚠️ Implemented and covered by contract tests against recorded fixtures, awaiting live verification.  
Detailed setup guides, quotas, and API quirks: [`docs/platforms/`](docs/platforms/).

Planned: scheduled publishing (`S1`), Threads, X, and comment replies with confirmation.

---

## Quick Start

### Option A: Interactive Setup (Node.js 24+)

Requires **Node.js 24 or newer** (for built-in `node:sqlite`).

```bash
git clone https://github.com/naradaagastyajiwanta/SocialMedia-MCP.git
cd SocialMedia-MCP
npm ci
npm run setup
```

`npm run setup` (see [`scripts/setup.mjs`](scripts/setup.mjs)):

- Generates `MCP_PATH_TOKEN` and `TOKEN_ENC_KEY` into `.env` (`chmod 600`), preserving existing secrets if `.env` already exists.
- Walks you through `PUBLIC_BASE_URL`, port, optional branding (`APP_NAME` / `CONTACT_EMAIL` for `/`, `/terms`, `/privacy`), and any platform credentials you want to add right now.
- Prints the exact OAuth Redirect URIs and MCP client connection command.

Build and start:

```bash
npm run build
npm start        # listens on 127.0.0.1:8794
curl -s http://127.0.0.1:8794/healthz   # -> ok
```

> **Back up `TOKEN_ENC_KEY` separately from `social.db`.** Without it, stored OAuth tokens cannot be decrypted and every account must be reconnected.

---

### Option B: Docker Compose (No Node 24 Required)

Ideal if your host runs Node 20/22 or you prefer isolated containers.

1. Clone the repo and create `.env`:

```bash
git clone https://github.com/naradaagastyajiwanta/SocialMedia-MCP.git
cd SocialMedia-MCP
cp .env.example .env
```

2. Generate the two required secrets in `.env` (or run `npm run setup` if Node 24 is installed):

```bash
sed -i "s|^MCP_PATH_TOKEN=.*|MCP_PATH_TOKEN=$(openssl rand -hex 32)|" .env
sed -i "s|^TOKEN_ENC_KEY=.*|TOKEN_ENC_KEY=$(openssl rand -base64 32)|" .env
chmod 600 .env
```

3. Build and start:

```bash
docker compose up -d
curl -s http://127.0.0.1:8794/healthz   # -> ok
```

SQLite data and temporary media uploads are persisted in the `social_mcp_data` Docker volume (`/app/data`).

---

### Option C: 60-Second Local HTTPS Trial (No VPS or Nginx)

Platform OAuth callbacks and media fetches require a **public `https://` URL**. To test locally without setting up a domain or nginx:

1. Start a temporary HTTPS tunnel:

```bash
cloudflared tunnel --url http://127.0.0.1:8794
```

2. Copy the printed `https://*.trycloudflare.com` URL into `PUBLIC_BASE_URL` in `.env` (and register `<that-url>/oauth/<platform>/callback` in your platform app).
3. Start or restart the server (`npm start` or `docker compose up -d`).

For a permanent production setup with **PM2, nginx, TLS (Certbot), and daily encrypted DB backups**, see [`deploy/nginx.conf.example`](deploy/nginx.conf.example), [`deploy/install-nginx.sh`](deploy/install-nginx.sh), and [`docs/DEPLOY.md`](docs/DEPLOY.md).

---

## Connect to Your MCP Client

Your MCP endpoint is:

```text
https://<your-domain>/mcp/<MCP_PATH_TOKEN>
```

> Treat this URL like a password — the secret path token authenticates all MCP requests. Leave OAuth fields empty when adding it as a connector.

**Claude Code:**

```bash
claude mcp add --transport http social https://<your-domain>/mcp/<MCP_PATH_TOKEN>
```

**Claude.ai (Web / Desktop / Mobile):**

Open **Settings → Connectors → Add custom connector** and paste `https://<your-domain>/mcp/<MCP_PATH_TOKEN>`.

**Cursor / Windsurf / Generic Streamable HTTP MCP JSON:**

```json
{
  "mcpServers": {
    "social": {
      "url": "https://<your-domain>/mcp/<MCP_PATH_TOKEN>"
    }
  }
}
```

To rotate the endpoint secret, change `MCP_PATH_TOKEN` in `.env`, restart the server, and update your client URL.

---

## Connecting Social Accounts (OAuth)

1. Create an app in each platform's developer portal and register its exact OAuth Redirect URI:

| Platform       | Redirect URI                                     | Setup Guide                                                  |
| -------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| Instagram      | `https://<your-domain>/oauth/instagram/callback` | [`docs/platforms/instagram.md`](docs/platforms/instagram.md) |
| Facebook Pages | `https://<your-domain>/oauth/facebook/callback`  | [`docs/platforms/facebook.md`](docs/platforms/facebook.md)   |
| YouTube        | `https://<your-domain>/oauth/youtube/callback`   | [`docs/platforms/youtube.md`](docs/platforms/youtube.md)     |
| LinkedIn       | `https://<your-domain>/oauth/linkedin/callback`  | [`docs/platforms/linkedin.md`](docs/platforms/linkedin.md)   |
| TikTok         | `https://<your-domain>/oauth/tiktok/callback`    | [`docs/platforms/tiktok.md`](docs/platforms/tiktok.md)       |

2. Add the app credentials to `.env` and restart the server (`pm2 restart social-mcp --update-env` or `docker compose up -d`).
3. Ask your AI assistant to run `connect_account` for the platform, open the returned one-time link (valid 10 minutes) in a browser logged into the account you want to connect, and approve.
4. Run `list_accounts` to verify it is connected.

> **Tips:** Platforms connect whichever account is currently logged into your browser — use an incognito window when connecting a second account. Apps in **Development / Testing** mode only allow accounts added as Testers/Test Users in the platform dashboard, which is sufficient for managing your own accounts.

---

## Uploading Local Videos & Images

Social platforms fetch media from a public `https://` URL. To publish a local file:

1. Ask your AI to call `request_upload` with a filename (`.mp4`, `.mov`, `.jpg`, `.jpeg`, `.png`). It returns a single-use `uploadUrl` (valid 15 minutes), a `publicUrl`, and a `curl` command.
2. Upload the file (your AI runs this automatically if it has file + network access; otherwise run it locally):

```bash
curl -T "/path/to/video.mp4" -H "Content-Type: video/mp4" "<uploadUrl>"
```

3. Use `publicUrl` in `create_draft`. Files are checked by byte signature (`ftyp`, JPEG, PNG), capped at `SOCIAL_MCP_MEDIA_MAX_MB`, and automatically deleted after `SOCIAL_MCP_MEDIA_KEEP_HOURS`.

---

## Tools Reference

| Tool                 | Purpose                                                         | Confirmation |
| -------------------- | --------------------------------------------------------------- | :----------: |
| `list_accounts`      | List connected accounts and token expiry (never returns tokens) |              |
| `connect_account`    | Start an OAuth connection; returns a single-use 10-minute link  |              |
| `disconnect_account` | Remove an account and its stored tokens from this server        |      ✅      |
| `create_draft`       | Create and validate a draft for one or more connected accounts  |              |
| `list_drafts`        | List drafts and their per-account publish results               |              |
| `publish_draft`      | Publish a draft to all of its target accounts                   |      ✅      |
| `delete_post`        | Delete a post that was published through this server            |      ✅      |
| `get_profile_stats`  | Followers, following, and post count                            |              |
| `list_posts`         | Recent posts with likes and comment counts                      |              |
| `get_post_insights`  | Reach, views, likes, shares, and other per-post metrics         |              |
| `list_comments`      | Comments on a post                                              |              |
| `request_upload`     | Generate a one-time upload link to host a local video or image  |              |

Tools marked ✅ must be invoked with `confirm=false` first to return a preview, then `confirm=true` only after explicit user approval.

---

## Configuration Reference

All environment variables are validated on startup in [`src/config.ts`](src/config.ts) (see [`.env.example`](.env.example)). Invalid values stop startup with a single readable error.

| Variable                                        | Required | Default           | Description                                                        |
| ----------------------------------------------- | :------: | ----------------- | ------------------------------------------------------------------ |
| `MCP_PATH_TOKEN`                                |    ✅    | —                 | Secret path token (≥ 32 characters)                                |
| `TOKEN_ENC_KEY`                                 |    ✅    | —                 | 32 random bytes encoded as base64 (AES-256-GCM key)                |
| `PUBLIC_BASE_URL`                               |    ⚠️    | —                 | Public `https://` origin. Required once any platform is configured |
| `SOCIAL_MCP_PORT`                               |          | `8794`            | HTTP listen port                                                   |
| `SOCIAL_MCP_HOST`                               |          | `127.0.0.1`       | HTTP listen host (`0.0.0.0` inside Docker)                         |
| `SOCIAL_MCP_DB`                                 |          | `social.db`       | SQLite database file path                                          |
| `APP_NAME`                                      |          | `SocialMedia-MCP` | Display name on public `/`, `/terms`, and `/privacy` pages         |
| `CONTACT_EMAIL`                                 |          | —                 | Optional operator contact email shown on `/terms` and `/privacy`   |
| `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET`     |          | —                 | Instagram app credentials (set both or neither)                    |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET`       |          | —                 | Facebook app credentials for Pages (set both or neither)           |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`     |          | —                 | Google OAuth client for YouTube (set both or neither)              |
| `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` |          | —                 | LinkedIn app credentials (set both or neither)                     |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`    |          | —                 | TikTok app credentials (set both or neither)                       |
| `SOCIAL_MCP_MEDIA_DIR`                          |          | `data/media`      | Temporary upload directory                                         |
| `SOCIAL_MCP_MEDIA_MAX_MB`                       |          | `300`             | Max upload size in MB                                              |
| `SOCIAL_MCP_MEDIA_KEEP_HOURS`                   |          | `24`              | Retention hours before uploaded media is auto-purged               |

Platforms without credentials remain usable for drafting/validation and clearly report that OAuth is not configured.

---

## Security Model

- **Secret endpoint:** `/mcp/<MCP_PATH_TOKEN>` uses constant-time comparison; wrong paths return `404`. [`deploy/nginx.conf.example`](deploy/nginx.conf.example) disables access logging on `/mcp/`, `/oauth/`, `/upload/`, and `/media/`.
- **Tokens encrypted at rest:** AES-256-GCM with random 12-byte IVs. Tokens never appear in tool responses, logs, or error messages; [`src/core/logger.ts`](src/core/logger.ts) recursively redacts sensitive keys.
- **Explicit confirmation & audit trail:** All public/destructive writes require `confirm=true` and are recorded in `audit_log`.
- **No double-posting:** `drafts.claimForPublishing` atomically locks drafts in SQLite, retries skip already-succeeded accounts, and `POST`/`PUT` requests are never auto-retried.
- **Own posts only:** `delete_post` only accepts `postId`s stored from previous publishes on this server.
- **SSRF & DNS-rebinding protection:** [`src/core/media-download.ts`](src/core/media-download.ts) enforces HTTPS-only, rejects private/loopback/link-local IPs at DNS resolution time and across every redirect hop, and enforces size limits while streaming.
- **Upload hardening:** Single-use SHA-256-hashed upload tokens, streaming byte-signature verification, unguessable 128-bit filenames, and periodic purge.

---

## Architecture & Development

```text
src/mcp/tools/  ──►  src/services/  ──►  src/platforms/<name>/
(Zod + format)       (business rules)    (isolated platform APIs)
                         │
                         ▼
                    src/store/ (SQLite repos & numbered migrations)
```

- [`src/context.ts`](src/context.ts): Single explicit composition root (tests inject `:memory:` SQLite and fake adapters).
- [`src/core/`](src/core): Shared primitives (`crypto`, `errors`, `http-client`, `logger`, `media-download`, `shape`).
- Stack: TypeScript (`strict`), Node.js 24 (`node:sqlite`), Express 5, `@modelcontextprotocol/sdk`, Zod v4, Vitest, ESLint, Prettier.

Commands:

```bash
npm run setup        # interactive .env generator
npm run dev          # run from TypeScript source via tsx
npm run check        # typecheck + lint + format:check + vitest + build
npm run format       # apply Prettier
```

All tests run offline: platform adapters are covered by contract tests against sanitized API fixtures, and services by in-memory integration/unit tests.

---

## Troubleshooting & FAQ

- **`SyntaxError` or `Cannot find module 'node:sqlite'`:** You are running Node < 24. Upgrade to Node.js 24+ or use [Docker Compose](#option-b-docker-compose-no-node-24-required).
- **`PUBLIC_BASE_URL is required when a platform is configured`:** Platform OAuth providers require an `https://` callback URL. Set `PUBLIC_BASE_URL` to your domain or a temporary `cloudflared` tunnel URL.
- **OAuth fails with tester/permission error during Development mode:** Add your own social account as a Tester / Test User in the Meta, Google, or TikTok developer dashboard (see [`docs/platforms/`](docs/platforms/)).
- **`request_upload` fails on nginx with `413 Request Entity Too Large`:** Ensure `client_max_body_size` on `/upload/` in nginx stays above `SOCIAL_MCP_MEDIA_MAX_MB` (400 MB default in [`deploy/nginx.conf.example`](deploy/nginx.conf.example)).
- **Lost `TOKEN_ENC_KEY`:** Encrypted tokens in `social.db` cannot be recovered without it. Re-generate `.env` if needed and re-connect accounts via `connect_account`.

---

## Contributing & License

Contributions are welcome! Before opening a pull request:

1. Read [`docs/SOP.md`](docs/SOP.md) and [`CLAUDE.md`](CLAUDE.md) for architecture boundaries, security rules, and Conventional Commit guidelines.
2. Keep changes focused (one PR per feature or fix) and add unit/contract tests using fake/fixture data — never post to production accounts from automated tests.
3. Ensure `npm run check` passes cleanly with no tracked secrets or runtime files.

Licensed under the [MIT License](LICENSE).
