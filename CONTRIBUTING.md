# Contributing to SocialMedia-MCP

Thank you for helping improve **SocialMedia-MCP**! Please read [`docs/SOP.md`](docs/SOP.md) and [`CLAUDE.md`](CLAUDE.md) for the full project conventions.

## Prerequisites

- **Node.js ≥ 24** (uses built-in `node:sqlite`)
- **npm** (`npm ci`)

## Local Development

```bash
git clone https://github.com/naradaagastyajiwanta/SocialMedia-MCP.git
cd SocialMedia-MCP
npm ci
npm run setup      # optional: creates .env for local manual testing
npm run dev        # run from TypeScript source via tsx
```

Before opening a pull request, verify everything passes:

```bash
npm run format     # apply Prettier
npm run check      # typecheck + lint + format:check + vitest + build
```

## Architecture & Coding Rules

Dependencies flow strictly in one direction:

```text
src/mcp/tools/  ──►  src/services/  ──►  src/platforms/<name>/
                                     └──►  src/store/
```

- **Thin MCP tools:** Validate inputs with Zod, call one service, format output. No SQL or platform HTTP calls inside tools.
- **Isolated platform adapters:** Only `src/platforms/<name>/` may know a platform's endpoints, fields, and quirks.
- **Strict TypeScript:** No `any`, use `import type` for type-only imports, `.js` extension on relative ESM imports, and no default exports.
- **Environment & logging:** Only `src/config.ts` may read `process.env`. Use `src/core/logger.ts` instead of `console.log`.
- **Two-step safety:** Public/destructive actions (`publish`, `delete`, `disconnect`, future `reply`) must always require `confirm=false` preview followed by `confirm=true` and write to `audit_log`. Never auto-retry non-idempotent publish calls.

## Testing Guidelines

- Automated tests run **100% offline** using `:memory:` SQLite, fake adapters, and sanitized response fixtures under `test/fixtures/`.
- **Never** publish to production social accounts from automated tests or experiments.
- When fixing a bug, write a failing test first, then fix it.

## Pull Request Workflow

1. Branch from `main` using a short-lived branch (`feat/<name>`, `fix/<name>`, `docs/<name>`).
2. Keep PRs focused (one feature or fix per PR) and use [Conventional Commits](https://www.conventionalcommits.org/).
3. Ensure `npm run check` passes with no tracked secrets or runtime files (`*.db`, `.env`, `data/`).
