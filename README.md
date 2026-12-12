<div align="center">

# SocialMedia-MCP

**A self-hosted [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server that lets AI assistants read analytics, draft content, host temporary media, and safely publish or delete posts across 5 social platforms.**

[![CI](https://img.shields.io/github/actions/workflow/status/naradaagastyajiwanta/SocialMedia-MCP/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/naradaagastyajiwanta/SocialMedia-MCP/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D24-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/typescript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/docker-ready-2496ed?style=flat-square&logo=docker&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-6b4fbb?style=flat-square)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

[Quick Start](#quick-start) · [How It Works](#how-safe-publishing-works) · [Platforms](#platform-support) · [Tools](#tools-reference) · [Security](#security-at-a-glance) · [Architecture](#architecture--development) · [Contributing](#contributing--license)

</div>

---

> [!IMPORTANT]
> **Safety by design:** Nothing is ever published or deleted without an explicit **two-step preview and confirmation** (`confirm=false` → user approval → `confirm=true`). OAuth tokens are encrypted at rest with **AES-256-GCM** inside a local SQLite database — zero external database or third-party SaaS required.

---

## Why SocialMedia-MCP?

Most social media integrations either hand your account credentials over to a commercial SaaS scheduler or rely on fragile scripts that risk double-posting. **SocialMedia-MCP** gives you full control on your own machine or VPS:

- **Explicit two-step guardrails:** `publish_draft`, `delete_post`, and `disconnect_account` always generate a preview first and refuse to execute until you explicitly confirm.
- **Atomic zero-duplicate publishing:** Drafts are locked atomically in SQLite (`claimForPublishing`), non-idempotent `POST`/`PUT` requests are never auto-retried, and retrying a partially failed multi-account publish skips accounts that already succeeded.
- **Zero-dependency persistence:** Powered by Node.js 24's built-in `node:sqlite` (WAL mode + forward-only numbered migrations) — nothing external to install or manage.
- **Built-in temporary media hosting:** Upload local `.mp4`, `.mov`, `.jpg`, or `.png` files through a single-use `PUT` link (`request_upload`) so social APIs can fetch them over HTTPS, with automatic cleanup after retention expires.
- **Stateless Streamable HTTP:** Server restarts never break active AI client sessions.

| Feature                  | SocialMedia-MCP               | Managed SaaS Schedulers  | Ad-hoc Custom Scripts    |
| ------------------------ | ----------------------------- | ------------------------ | ------------------------ |
| **Ownership & Cost**     | 100% self-hosted, MIT license | Monthly subscription     | Self-hosted              |
| **Credential Storage**   | AES-256-GCM in local SQLite   | Stored on vendor servers | Often plaintext `.env`   |
| **Approval Guardrail**   | Mandatory 2-step preview      | Varies                   | Usually none             |
| **Double-Post Defense**  | Atomic DB lock + no-retry     | Handled by vendor        | Easy to trigger on retry |
| **Runtime Dependencies** | Node 24+ (or single Docker)   | Cloud account            | Custom per-script setup  |

---

## How Safe Publishing Works

Every public write goes through validation, a mandatory human-in-the-loop preview, an atomic database lock, and an audit trail:

```mermaid
sequenceDiagram
    actor User
    participant AI as "AI Client (Claude / Cursor)"
    participant MCP as "SocialMedia-MCP"
    participant DB as "SQLite (WAL + AES-256-GCM)"
    participant API as "Social Platform API"

    User->>AI: "Draft and post this video to YouTube & LinkedIn"
    AI->>MCP: create_draft(account_ids, caption, media, options)
    MCP->>MCP: Validate rules per target platform
    MCP->>DB: Save draft + record audit_log
    MCP-->>AI: Draft ID

    AI->>MCP: publish_draft(draft_id, confirm=false)
    MCP-->>AI: Preview (targets, caption, media, options)
    AI-->>User: Show preview & ask for approval

    User->>AI: "Looks good, publish it"
    AI->>MCP: publish_draft(draft_id, confirm=true)
    MCP->>DB: Atomic claimForPublishing (status = "publishing")
    MCP->>API: Single-attempt publish (no auto-retry on POST/PUT)
    API-->>MCP: Post ID & URL
    MCP->>DB: Save per-account results + audit_log
    MCP-->>AI: Final publish report
```

---

## Real-World Workflow Example

Once connected to Claude, Cursor, or another MCP client, you interact in plain English:

<details open>
<summary><strong>Example conversation: upload a local video, preview across platforms, and publish</strong></summary>

1. **You:**
   > Upload `/Users/me/clips/launch-demo.mp4` and draft a post for my YouTube channel (`private`, not made for kids) and LinkedIn profile. Show me the preview first.
2. **Your AI calls:** `list_accounts` → `request_upload({ filename: "launch-demo.mp4" })` → uploads the file via `curl -T ...` → `create_draft(...)` → `publish_draft({ draft_id, confirm: false })`.
3. **Your AI replies with the preview:**
   > **Preview — nothing has been published yet:**
   >
   > - **Targets:** `youtube/My Channel`, `linkedin/Jane Doe`
   > - **Caption:** `Launching v1.0 today — full walkthrough inside.`
   > - **Media:** `https://social.example.com/media/<32-hex>.mp4`
   > - **Options:** `{ privacy: "private", made_for_kids: false, visibility: "public" }`
   >
   > Confirm to publish?
4. **You:**
   > Yes, publish now.
5. **Your AI calls:** `publish_draft({ draft_id, confirm: true })` and returns the live post IDs and URLs.

</details>

---

## Platform Support

| Capability              | Instagram                     | Facebook (Page)                     | YouTube              | LinkedIn (Profile)         | TikTok                                       |
| ----------------------- | ----------------------------- | ----------------------------------- | -------------------- | -------------------------- | -------------------------------------------- |
| Connect (OAuth)         | ✅                            | ✅ (supports multi-Page)            | ✅                   | ✅                         | ⚠️                                           |
| Profile, posts, metrics | ✅                            | ✅                                  | ✅                   | ❌ not offered by API      | ⚠️                                           |
| Comments                | ✅                            | ✅                                  | ✅                   | ❌                         | ❌ not offered by API                        |
| Publish                 | ✅ image · ⚠️ carousel, Reels | ✅ text · ⚠️ photo(s), video, Reels | ✅ video (resumable) | ✅ text, video · ⚠️ images | ⚠️ video (`direct` or `inbox`)               |
| Delete                  | ❌ not offered by API         | ✅                                  | ✅                   | ✅                         | ❌ not offered by API                        |
| Token lifecycle         | 60 days (auto-refreshed)      | Non-expiring Page token             | Refreshed on demand  | 60 days (reconnect after)  | 24h access / 365d rotating refresh on demand |

✅ Verified end-to-end against live accounts · ⚠️ Implemented and covered by contract tests against recorded API fixtures, awaiting live verification.  
Per-platform developer app setup, quotas, and API quirks: [`docs/platforms/`](docs/platforms/).

<details>
<summary><strong>Platform-specific draft options (<code>create_draft.options</code>)</strong></summary>

| Platform      | Supported `options` Keys                                                                                                                                                                           | Notes & Defaults                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Instagram** | `share_to_feed` (`boolean`)                                                                                                                                                                        | Used when publishing Reels (`video`); caption ≤ 2,200 chars, hashtags ≤ 30.                               |
| **Facebook**  | `link` (`http/https`), `mode` (`"feed"` \| `"reel"`), `title` (`string`), `share_to_feed` (`boolean`)                                                                                              | `link` is text-only (no media); caption ≤ 63,206 chars; max 10 photos or 1 video.                         |
| **YouTube**   | `made_for_kids` (**required** `boolean`), `title` (`string`), `privacy` (`"private"` \| `"unlisted"` \| `"public"`), `tags` (`string[]`), `category_id` (`string`)                                 | Defaults: `privacy="private"`, `category_id="22"`; `title` falls back to line 1 of caption (≤ 100 chars). |
| **LinkedIn**  | `visibility` (`"public"` \| `"connections"`)                                                                                                                                                       | Default: `"public"`; caption ≤ 3,000 chars; up to 9 images or 1 video.                                    |
| **TikTok**    | `mode` (`"direct"` \| `"inbox"`), `privacy` (`"SELF_ONLY"` \| `"PUBLIC_TO_EVERYONE"` \| `"MUTUAL_FOLLOW_FRIENDS"` \| `"FOLLOWER_OF_CREATOR"`), `disable_comment`, `disable_duet`, `disable_stitch` | Defaults: `mode="direct"`, `privacy="SELF_ONLY"`; caption ≤ 2,200 chars; 1 video.                         |

</details>

---

## Quick Start

Choose the installation path that best fits your environment:

### Option A: Interactive Setup (Node.js 24+)

Requires **Node.js 24 or newer** (for built-in `node:sqlite`).

```bash
git clone https://github.com/naradaagastyajiwanta/SocialMedia-MCP.git
cd SocialMedia-MCP
npm ci
npm run setup
```

`npm run setup` ([`scripts/setup.mjs`](scripts/setup.mjs)) automatically:

- Generates `MCP_PATH_TOKEN` and `TOKEN_ENC_KEY` into `.env` (`chmod 600`), safely preserving existing keys if `.env` already exists.
- Prompts for `PUBLIC_BASE_URL`, port, optional branding (`APP_NAME` / `CONTACT_EMAIL` for `/`, `/terms`, `/privacy`), and any platform credentials you want to configure now.
- Prints exact OAuth Redirect URIs and your ready-to-paste MCP connection command.

Then build and start:

```bash
npm run build
npm start                              # listens on 127.0.0.1:8794
curl -s http://127.0.0.1:8794/healthz  # -> ok
```

> [!CAUTION]
> **Back up `TOKEN_ENC_KEY` separately from `social.db`!** Without `TOKEN_ENC_KEY` (e.g. saved in a password manager), encrypted OAuth tokens inside `social.db` cannot be decrypted and every account will need to be reconnected.

---

### Option B: Docker Compose (No Node 24 Required)

Best if your machine runs Node 20/22 or you prefer isolated containers.

1. Clone and create `.env`:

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
curl -s http://127.0.0.1:8794/healthz  # -> ok
```

SQLite data and temporary media uploads are persisted in the `social_mcp_data` Docker volume (`/app/data`).

---

### Option C: 60-Second Local HTTPS Trial (No VPS or Nginx)

Social platform OAuth callbacks and media downloads require a **public `https://` URL**. To try everything locally without buying a domain or configuring nginx:

1. Start a temporary tunnel pointing at your local server:

```bash
cloudflared tunnel --url http://127.0.0.1:8794
```

2. Copy the printed `https://*.trycloudflare.com` URL into `PUBLIC_BASE_URL` in `.env` (and register `<that-url>/oauth/<platform>/callback` in your platform's developer app).
3. Start or restart the server (`npm start` or `docker compose up -d`).

<details>
<summary><strong>Production deployment (PM2 + Nginx + Certbot TLS + daily DB backups)</strong></summary>

1. Point a DNS record (e.g. `social.example.com`) to your server.
2. Build and run with PM2 using the portable [`ecosystem.config.cjs`](ecosystem.config.cjs):

```bash
npm run build
pm2 start ecosystem.config.cjs
pm2 save
```

3. Install the hardened nginx reverse proxy template ([`deploy/nginx.conf.example`](deploy/nginx.conf.example)) and provision TLS:

```bash
sudo CERTBOT_EMAIL=you@example.com bash deploy/install-nginx.sh social.example.com
curl -s https://social.example.com/healthz  # -> ok
```

4. Schedule encrypted daily backups using [`scripts/backup-db.mjs`](scripts/backup-db.mjs). Full production notes: [`docs/DEPLOY.md`](docs/DEPLOY.md).

</details>

---

## Connect to Your MCP Client

Your MCP endpoint URL is:

```text
https://<your-domain>/mcp/<MCP_PATH_TOKEN>
```

> [!TIP]
> Treat this URL like a password — the secret path token authenticates every MCP call. Leave any OAuth fields blank when adding this connector in your client.

**Claude Code:**

```bash
claude mcp add --transport http social https://<your-domain>/mcp/<MCP_PATH_TOKEN>
```

**Claude.ai (Web / Desktop / Mobile):**

Go to **Settings → Connectors → Add custom connector** and paste `https://<your-domain>/mcp/<MCP_PATH_TOKEN>`.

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

To rotate the endpoint secret, replace `MCP_PATH_TOKEN` in `.env`, restart the server, and update the URL in your client.

---

## Connecting Social Accounts (OAuth)

1. Create an app in each platform's developer portal and register its exact Redirect URI:

| Platform       | OAuth Redirect URI                               | Setup Guide                                                  |
| -------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| Instagram      | `https://<your-domain>/oauth/instagram/callback` | [`docs/platforms/instagram.md`](docs/platforms/instagram.md) |
| Facebook Pages | `https://<your-domain>/oauth/facebook/callback`  | [`docs/platforms/facebook.md`](docs/platforms/facebook.md)   |
| YouTube        | `https://<your-domain>/oauth/youtube/callback`   | [`docs/platforms/youtube.md`](docs/platforms/youtube.md)     |
| LinkedIn       | `https://<your-domain>/oauth/linkedin/callback`  | [`docs/platforms/linkedin.md`](docs/platforms/linkedin.md)   |
| TikTok         | `https://<your-domain>/oauth/tiktok/callback`    | [`docs/platforms/tiktok.md`](docs/platforms/tiktok.md)       |

2. Add the app credentials to `.env` and restart (`pm2 restart social-mcp --update-env` or `docker compose up -d`).
3. Ask your AI to run `connect_account` for that platform, open the returned single-use link (valid 10 minutes) in a browser logged into the account you want to connect, and approve.
4. Run `list_accounts` to confirm it appears.

> **Multiple accounts & Development mode:** OAuth connects whichever account is active in your browser — use an incognito window for a second account. Apps in **Development / Testing** mode only accept accounts listed as Testers/Test Users in the developer portal, which is enough for your own accounts without waiting for full App Review.

---

## Uploading Local Videos & Images

Social APIs fetch media from a public `https://` URL. To publish a local file:

1. Ask your AI to call `request_upload` with a filename (`.mp4`, `.mov`, `.jpg`, `.jpeg`, or `.png`). It returns a one-time `uploadUrl` (valid 15 minutes), a `publicUrl`, and a `curl` command.
2. Upload the file (AI clients with file + network access run this automatically; otherwise run it locally):

```bash
curl -T "/path/to/video.mp4" -H "Content-Type: video/mp4" "<uploadUrl>"
```

3. Pass `publicUrl` into `create_draft`. Uploaded files are verified by byte signature (`ftyp`, JPEG, PNG), capped at `SOCIAL_MCP_MEDIA_MAX_MB`, and purged automatically after `SOCIAL_MCP_MEDIA_KEEP_HOURS`.

---

## Tools Reference

### Accounts

| Tool                 | Purpose                                                          | Confirmation |
| -------------------- | ---------------------------------------------------------------- | :----------: |
| `list_accounts`      | List connected accounts and token expiry (tokens never returned) |              |
| `connect_account`    | Generate a single-use 10-minute OAuth link for a platform        |              |
| `disconnect_account` | Remove an account and its encrypted tokens from this server      |      ✅      |

### Drafting, Publishing & Cleanup

| Tool            | Purpose                                                          | Confirmation |
| --------------- | ---------------------------------------------------------------- | :----------: |
| `create_draft`  | Create and validate a draft against all target platform adapters |              |
| `list_drafts`   | List drafts (newest first), optionally filtered by status        |              |
| `publish_draft` | Publish a draft to all of its target accounts                    |      ✅      |
| `delete_post`   | Delete a post that was published through this server             |      ✅      |

### Analytics & Comments

| Tool                | Purpose                                                     | Confirmation |
| ------------------- | ----------------------------------------------------------- | :----------: |
| `get_profile_stats` | Followers, following, and post count of a connected account |              |
| `list_posts`        | Recent posts with likes and comment counts                  |              |
| `get_post_insights` | Reach, views, likes, shares, and other per-post metrics     |              |
| `list_comments`     | Comments on a post                                          |              |

### Temporary Media

| Tool             | Purpose                                                       | Confirmation |
| ---------------- | ------------------------------------------------------------- | :----------: |
| `request_upload` | Reserve a one-time upload link to host a local video or image |              |

Tools marked ✅ must be called with `confirm=false` first to inspect a preview, then `confirm=true` only after explicit user approval.

---

## Configuration Reference

All environment variables are validated at startup in [`src/config.ts`](src/config.ts) (see [`.env.example`](.env.example)). Invalid values fail fast with a single readable error.

| Variable                                        | Required | Default           | Description                                                        |
| ----------------------------------------------- | :------: | ----------------- | ------------------------------------------------------------------ |
| `MCP_PATH_TOKEN`                                |    ✅    | —                 | Secret in `/mcp/<token>` (≥ 32 characters)                         |
| `TOKEN_ENC_KEY`                                 |    ✅    | —                 | 32 random bytes, base64-encoded (AES-256-GCM key)                  |
| `PUBLIC_BASE_URL`                               |    ⚠️    | —                 | Public `https://` origin. Required once any platform is configured |
| `SOCIAL_MCP_PORT`                               |          | `8794`            | HTTP listen port                                                   |
| `SOCIAL_MCP_HOST`                               |          | `127.0.0.1`       | HTTP listen host (`0.0.0.0` in Docker)                             |
| `SOCIAL_MCP_DB`                                 |          | `social.db`       | SQLite database file path                                          |
| `APP_NAME`                                      |          | `SocialMedia-MCP` | Display name on public `/`, `/terms`, and `/privacy` pages         |
| `CONTACT_EMAIL`                                 |          | —                 | Optional operator email rendered on `/terms` and `/privacy`        |
| `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET`     |          | —                 | Instagram app credentials (set both or neither)                    |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET`       |          | —                 | Facebook app credentials for Pages (set both or neither)           |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`     |          | —                 | Google OAuth client for YouTube (set both or neither)              |
| `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` |          | —                 | LinkedIn app credentials (set both or neither)                     |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`    |          | —                 | TikTok app credentials (set both or neither)                       |
| `SOCIAL_MCP_MEDIA_DIR`                          |          | `data/media`      | Temporary upload directory                                         |
| `SOCIAL_MCP_MEDIA_MAX_MB`                       |          | `300`             | Max upload size in MB                                              |
| `SOCIAL_MCP_MEDIA_KEEP_HOURS`                   |          | `24`              | Hours before uploaded media files are auto-purged                  |

Platforms without credentials remain available for draft validation and report clearly that OAuth is not configured.

---

## Security at a Glance

| Threat / Risk                  | Defense                                                                                       | Source                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Unauthorized MCP access**    | Constant-time path token check (`timingSafeEqual`); `404` on mismatch; nginx access logs off  | [`src/http/auth.ts`](src/http/auth.ts)                                                                       |
| **Token theft at rest / logs** | AES-256-GCM with random 12-byte IVs; recursive log key redaction; structure-only shape errors | [`src/core/crypto.ts`](src/core/crypto.ts), [`src/core/logger.ts`](src/core/logger.ts)                       |
| **Accidental public actions**  | Two-step `confirm=false` preview before `confirm=true`; every write recorded in `audit_log`   | [`src/services/publish.service.ts`](src/services/publish.service.ts)                                         |
| **Duplicate posts on retry**   | Atomic SQLite `claimForPublishing`; skips succeeded accounts; zero retries on `POST`/`PUT`    | [`src/store/drafts.repo.ts`](src/store/drafts.repo.ts), [`src/core/http-client.ts`](src/core/http-client.ts) |
| **Deleting third-party posts** | `delete_post` only accepts `postId`s recorded from this server's own publishes                | [`src/services/delete.service.ts`](src/services/delete.service.ts)                                           |
| **SSRF & DNS rebinding**       | HTTPS-only, public-IP DNS check at connect time and per redirect hop, streaming byte cap      | [`src/core/media-download.ts`](src/core/media-download.ts)                                                   |
| **Malicious media uploads**    | Single-use SHA-256 upload tokens, streaming magic-byte checks (`ftyp`/JPEG/PNG), auto-purge   | [`src/services/media.service.ts`](src/services/media.service.ts)                                             |

---

## Architecture & Development

Dependencies flow strictly in one direction ([`docs/adr/0001-stateless-http-and-explicit-wiring.md`](docs/adr/0001-stateless-http-and-explicit-wiring.md)):

```mermaid
flowchart LR
    HTTP["Express 5 (HTTP + OAuth + Media)"] --> Tools["MCP Tools (Zod + Format)"]
    Tools --> Services["Services (Business Rules)"]
    Services --> Platforms["Platform Adapters (IG / FB / YT / LI / TT)"]
    Services --> Store["SQLite Store (node:sqlite + Migrations)"]
```

- **Composition root:** [`src/context.ts`](src/context.ts) wires DB, repos, adapters, and services explicitly — tests inject `:memory:` SQLite and fake adapters with zero network access.
- **Stack:** TypeScript (`strict`), Node.js 24 (`node:sqlite`), Express 5, `@modelcontextprotocol/sdk`, Zod v4, Vitest, ESLint, Prettier.

```bash
npm run setup        # interactive .env generator
npm run dev          # run directly from TypeScript via tsx
npm run check        # typecheck + lint + format:check + vitest + build
npm run format       # apply Prettier
```

---

## Roadmap

- [x] Foundation: stateless Streamable HTTP MCP, AES-256-GCM token store, SQLite migrations, SSRF guard, CI (`R0`)
- [x] Instagram, Facebook Pages, YouTube, LinkedIn, and TikTok adapters
- [x] Temporary public media hosting (`request_upload`) & two-step `delete_post` / `disconnect_account`
- [x] Open-source onboarding: interactive `npm run setup`, Docker Compose, configurable legal pages
- [ ] Scheduled publishing (`S1` — `schedule_post`, `list_scheduled`, `cancel_scheduled`, background worker)
- [ ] Threads & X adapters
- [ ] Two-step comment replies (`reply_comment`) & token health summary

---

## Troubleshooting & FAQ

<details>
<summary><strong><code>SyntaxError</code> or <code>Cannot find module 'node:sqlite'</code></strong></summary>

You are running Node.js &lt; 24. Upgrade to **Node.js 24+** or run via [Docker Compose](#option-b-docker-compose-no-node-24-required).

</details>

<details>
<summary><strong><code>PUBLIC_BASE_URL is required when a platform is configured</code></strong></summary>

OAuth callbacks require an `https://` origin. Set `PUBLIC_BASE_URL` to your domain or a temporary `cloudflared` tunnel URL in `.env`.

</details>

<details>
<summary><strong>OAuth fails with tester / scope errors in Development mode</strong></summary>

During Development / Testing mode, Meta, Google, and TikTok only permit accounts explicitly added as **Testers / Test Users** in the platform dashboard. See the step-by-step guides under [`docs/platforms/`](docs/platforms/).

</details>

<details>
<summary><strong><code>request_upload</code> fails with HTTP <code>413 Request Entity Too Large</code> behind nginx</strong></summary>

Make sure `client_max_body_size` on the `location ~ ^/upload/` block in nginx stays larger than `SOCIAL_MCP_MEDIA_MAX_MB` (400 MB default in [`deploy/nginx.conf.example`](deploy/nginx.conf.example)).

</details>

<details>
<summary><strong>What happens if I lose <code>TOKEN_ENC_KEY</code>?</strong></summary>

Encrypted OAuth tokens stored in `social.db` cannot be recovered without `TOKEN_ENC_KEY`. Re-generate secrets with `npm run setup` (or remove old account rows) and reconnect your accounts via `connect_account`.

</details>

---

## Contributing & License

Contributions are welcome!

1. Read [`docs/SOP.md`](docs/SOP.md) and [`CLAUDE.md`](CLAUDE.md) for architecture boundaries, security rules, and Conventional Commit conventions.
2. Keep pull requests focused (one feature or fix per PR) and cover new logic with offline unit/contract tests — never post to production accounts from automated tests.
3. Run `npm run check` before opening a PR and ensure no secrets or runtime data are tracked.

Licensed under the [MIT License](LICENSE).
