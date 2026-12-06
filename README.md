# SocialMedia-MCP

MCP server to manage social media from Claude: pull data, draft, schedule and publish posts.

Priority: Instagram → YouTube → LinkedIn, then Facebook, Threads, TikTok, X.

## Status

Phase 1 (skeleton): HTTP MCP server, encrypted token store, drafts, audit log, two-step `publish_draft`, two-step `delete_post` (only posts published through this server; LinkedIn and YouTube), and `request_upload` (one-time link to put a video/image online temporarily so platforms can fetch it), and two-step `disconnect_account` (removes an account and its tokens from this server).
Platform adapters are stubs; they are built one by one.

Layered code (tools → services → platforms/store), numbered SQL migrations, CI. See `docs/SOP.md` for the working rules and roadmap.

## Run

```
cp .env.example .env   # fill MCP_PATH_TOKEN (>=32 chars) and TOKEN_ENC_KEY (openssl rand -base64 32)
npm ci && npm run build && npm start
npm run check   # typecheck + lint + format + test + build
```

Endpoint: `POST http://127.0.0.1:8794/mcp/<MCP_PATH_TOKEN>`
