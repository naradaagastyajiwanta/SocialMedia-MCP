# SocialMedia-MCP

MCP server to manage social media from Claude: pull data, draft, schedule and publish posts.

Priority: Instagram → YouTube → LinkedIn, then Facebook, Threads, TikTok, X.

## Status
Phase 1 (skeleton): HTTP MCP server, encrypted token store, drafts, audit log, two-step `publish_draft`.
Platform adapters are stubs; they are built one by one.

## Run
```
cp .env.example .env   # fill MCP_PATH_TOKEN (>=32 chars) and TOKEN_ENC_KEY (openssl rand -base64 32)
npm install && npm run build && npm start
```
Endpoint: `POST http://127.0.0.1:8794/mcp/<MCP_PATH_TOKEN>`
