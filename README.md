# SocialMedia-MCP

[![CI](https://github.com/naradaagastyajiwanta/SocialMedia-MCP/actions/workflows/ci.yml/badge.svg)](https://github.com/naradaagastyajiwanta/SocialMedia-MCP/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D24-339933)
![TypeScript](https://img.shields.io/badge/typescript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-blue)

A self-hosted [Model Context Protocol](https://modelcontextprotocol.io) server that lets Claude manage your social media accounts: read profile and post analytics, draft content, and publish or delete posts, with an explicit confirmation step before anything goes public.

## Contents

- [What it does](#what-it-does)
- [Platform support](#platform-support)
- [Tools](#tools)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Connect it to Claude](#connect-it-to-claude)
- [Connecting accounts](#connecting-accounts)
- [Uploading your own videos and images](#uploading-your-own-videos-and-images)
- [Security model](#security-model)
- [Architecture](#architecture)
- [Development](#development)
- [Documentation](#documentation)

## What it does

- **Read**: profile statistics, recent posts, per-post insights and comments.
- **Publish**: text, image and video posts with a **two-step flow**. A preview is shown first; nothing is published until the user confirms.
- **Delete**: remove posts that were published through this server (two-step as well).
- **Multiple accounts**: several accounts per platform, one draft to many accounts, safe retries after a partial failure (an account that already succeeded is never posted to twice).
- **Media**: put a local video or image online temporarily through a one-time upload link, so platforms can fetch it.
- **Audit trail**: every write action is recorded.

## Platform support

All three platforms were tested end to end against real accounts. Status of each capability:

| Capability              | Instagram                      | Facebook (Page)                     | YouTube          | LinkedIn (profile)         | TikTok                                     |
| ----------------------- | ------------------------------ | ----------------------------------- | ---------------- | -------------------------- | ------------------------------------------ |
| Connect (OAuth)         | ✅                             | ✅                                  | ✅               | ✅                         | ⚠️                                         |
| Profile, posts, metrics | ✅                             | ✅                                  | ✅               | ❌ not offered by the API  | ⚠️                                         |
| Comments                | ✅                             | ✅                                  | ✅               | ❌                         | ❌ not offered by the API                  |
| Publish                 | ✅ image · ⚠️ carousel, Reels  | ✅ text · ⚠️ photo(s), video, Reels | ✅ video         | ✅ text, video · ⚠️ images | ⚠️ video (direct / inbox)                  |
| Delete                  | ❌ not offered by the API      | ✅                                  | ✅               | ✅                         | ❌ not offered by the API                  |
| Token lifetime          | 60 days, renewed automatically | non-expiring page token             | refreshed on use | 60 days, reconnect after   | 24h access, 365d rotating refresh (on use) |

✅ verified live · ⚠️ implemented and covered by tests, not yet verified live. Per-platform notes, limits and findings: [`docs/platforms/`](docs/platforms/).

Planned: Threads, X, scheduled publishing.

## Tools

| Tool                 | Purpose                                                          | Confirmation |
| -------------------- | ---------------------------------------------------------------- | :----------: |
| `list_accounts`      | Connected accounts and token expiry (tokens are never returned)  |              |
| `connect_account`    | Start an OAuth connection; returns a one-time link               |              |
| `disconnect_account` | Remove an account and its stored tokens from this server         |      ✅      |
| `create_draft`       | Create a draft for one or more accounts (validated per platform) |              |
| `list_drafts`        | List drafts and their per-account results                        |              |
| `publish_draft`      | Publish a draft to all of its accounts                           |      ✅      |
| `delete_post`        | Delete a post published through this server                      |      ✅      |
| `get_profile_stats`  | Followers, media count and similar                               |              |
| `list_posts`         | Recent posts with basic counts                                   |              |
| `get_post_insights`  | Reach, views, likes and other metrics for one post               |              |
| `list_comments`      | Comments on a post                                               |              |
| `request_upload`     | One-time link to put a local video or image online temporarily   |              |

Tools marked ✅ must be called twice: first without `confirm` to get a preview, then with `confirm=true` after the user approves.

## Quick start

Requirements: Node.js 24+ (uses the built-in `node:sqlite`), and a public HTTPS hostname if you want to connect accounts or let Claude reach the server.

```bash
git clone https://github.com/naradaagastyajiwanta/SocialMedia-MCP.git
cd SocialMedia-MCP
npm ci
cp .env.example .env
```

Fill the two required values in `.env`:

```bash
MCP_PATH_TOKEN=$(openssl rand -hex 32)      # secret path of the MCP endpoint (at least 32 characters)
TOKEN_ENC_KEY=$(openssl rand -base64 32)    # AES-256-GCM key for stored tokens
```

> **Back up `TOKEN_ENC_KEY` separately from the database.** Without it the stored tokens cannot be decrypted and every account has to be reconnected.

```bash
npm run build
npm start        # listens on 127.0.0.1:8794
```

The MCP endpoint is `POST http://127.0.0.1:8794/mcp/<MCP_PATH_TOKEN>`; a health check is available at `GET /healthz`.

For a production setup (PM2, nginx with TLS, daily database backup) see [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Configuration

Everything is read from environment variables (or `.env`) in one place, `src/config.ts`; invalid values stop the server at startup with a readable error.

| Variable                                        | Required | Description                                                                                 |
| ----------------------------------------------- | :------: | ------------------------------------------------------------------------------------------- |
| `MCP_PATH_TOKEN`                                |    ✅    | Secret in the endpoint path, at least 32 characters                                         |
| `TOKEN_ENC_KEY`                                 |    ✅    | 32 random bytes, base64                                                                     |
| `PUBLIC_BASE_URL`                               |    ⚠️    | Public `https` origin. Required as soon as any platform is configured (OAuth redirect URIs) |
| `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET`     |          | Instagram app credentials. Set both or neither                                              |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET`       |          | Facebook app credentials for Pages. Set both or neither                                     |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`     |          | Google OAuth client for YouTube. Set both or neither                                        |
| `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` |          | LinkedIn app credentials. Set both or neither                                               |
| `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`    |          | TikTok app credentials. Set both or neither                                                 |
| `SOCIAL_MCP_PORT`, `SOCIAL_MCP_HOST`            |          | Defaults `8794` and `127.0.0.1`                                                             |
| `SOCIAL_MCP_DB`                                 |          | SQLite file, default `social.db`                                                            |
| `SOCIAL_MCP_MEDIA_DIR`                          |          | Temporary media folder, default `data/media`                                                |
| `SOCIAL_MCP_MEDIA_MAX_MB`                       |          | Upload size limit, default `300`                                                            |
| `SOCIAL_MCP_MEDIA_KEEP_HOURS`                   |          | How long uploaded media stays online, default `24`                                          |

A platform without credentials stays available for drafting and validation, and reports clearly that it is not configured.

## Connect it to Claude

Add a **custom connector** (Claude settings → Connectors) with the URL:

```
https://<your-domain>/mcp/<MCP_PATH_TOKEN>
```

Leave the OAuth fields empty: the secret path is the credential, so treat the URL like a password. With Claude Code:

```bash
claude mcp add --transport http social https://<your-domain>/mcp/<MCP_PATH_TOKEN>
```

To rotate the secret, change `MCP_PATH_TOKEN`, restart the server and update the connector URL.

## Connecting accounts

1. Create an app on each platform and register the redirect URI `https://<your-domain>/oauth/<platform>/callback` (`instagram`, `facebook`, `youtube`, `linkedin` or `tiktok`). Step-by-step guides: [Instagram](docs/platforms/instagram.md), [Facebook](docs/platforms/facebook.md), [YouTube](docs/platforms/youtube.md), [LinkedIn](docs/platforms/linkedin.md), [TikTok](docs/platforms/tiktok.md).
2. Put the credentials in `.env` and restart the server.
3. Ask Claude to call `connect_account` for the platform, open the returned link while logged in as the account you want, and approve. The account then appears in `list_accounts`.

Keep in mind that the account is whichever one is logged in at the provider, so use a private window when connecting a second account. Apps in development mode only accept accounts that are listed as testers or test users, which is enough for your own accounts.

## Uploading your own videos and images

Platforms fetch media from a public URL, so a local file has to be put online first:

1. Claude calls `request_upload` with a file name and receives a one-time upload link and the future public URL.
2. The file is sent with `curl -T <file> -H "Content-Type: video/mp4" <upload link>`. Claude runs this itself when it has the file and network access; otherwise it gives you the command.
3. The public URL is then used as the media URL in `create_draft`.

Uploads accept `mp4`, `mov`, `jpg` and `png` (the file content must match its extension), are limited by `SOCIAL_MCP_MEDIA_MAX_MB`, and are deleted automatically after `SOCIAL_MCP_MEDIA_KEEP_HOURS`.

## Security model

- **Secret endpoint.** The MCP endpoint lives under `/mcp/<MCP_PATH_TOKEN>` (constant-time comparison); anything else returns 404. nginx exposes only the MCP path, the OAuth callbacks, the upload and media paths, and `/healthz`, and keeps secret-bearing URLs out of its access log.
- **Tokens encrypted at rest** (AES-256-GCM) and never returned by any tool, log line or error message. The logger redacts token-like fields.
- **Explicit confirmation** for every public or destructive action, plus an audit log.
- **No duplicate posts.** Publishing is claimed atomically, a retry skips accounts that already succeeded, and publish calls are never retried automatically: if the outcome of a request is unknown, the error says so instead of repeating it.
- **Only own posts can be deleted.** Post IDs come from the stored publish results, never from the caller, and are format-checked before any platform call.
- **OAuth state** is random, single-use and expires in 10 minutes.
- **SSRF protection** for downloaded media: HTTPS only, public addresses only (checked at connect time and on every redirect), size-limited.
- **Uploads** use single-use links with a short lifetime, signature checks on file content, a size cap enforced while streaming, unguessable file names and automatic cleanup.

Never commit `.env`, database files or the media folder; they are git-ignored, and CI fails if secrets or runtime files are tracked.

## Architecture

```
tools  →  services  →  platforms / store
(MCP)     (rules)      (APIs, SQLite)
```

- `src/mcp/tools/`: thin MCP tools: validate input with zod, call a service, format the result.
- `src/services/`: business rules (publishing, deleting, OAuth, token refresh, media).
- `src/platforms/<name>/`: the only code that knows a platform's API: schemas, client, auth, read, publish.
- `src/store/`: SQLite repositories and numbered migrations.
- `src/context.ts`: the single composition root; tests build their own context with fake adapters.

Stack: TypeScript (strict), Node 24 with `node:sqlite`, Express 5, MCP SDK (stateless Streamable HTTP), zod, Vitest, ESLint, Prettier.

## Development

```bash
npm run dev         # run from source
npm run check       # typecheck + lint + format check + tests + build (required before a PR)
npm run format      # apply Prettier
```

Tests never touch real accounts: platform adapters are covered by contract tests against recorded response shapes, and services by in-memory contexts with fake adapters. Work follows short-lived branches, Conventional Commits and squash-merged pull requests; see [`docs/SOP.md`](docs/SOP.md).

## Documentation

| Document                             | Contents                                                    |
| ------------------------------------ | ----------------------------------------------------------- |
| [`docs/SOP.md`](docs/SOP.md)         | Working rules, architecture, git workflow, roadmap, lessons |
| [`docs/DEPLOY.md`](docs/DEPLOY.md)   | Production setup: PM2, nginx, TLS, backups, secret rotation |
| [`docs/platforms/`](docs/platforms/) | Per-platform setup, limits and live test results            |
| [`docs/adr/`](docs/adr/)             | Architecture decision records                               |
| [`CLAUDE.md`](CLAUDE.md)             | Short rules for AI coding assistants working in this repo   |

Most documents under `docs/` are written in Indonesian.

## License

MIT
