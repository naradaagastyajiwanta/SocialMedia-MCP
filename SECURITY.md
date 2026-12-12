# Security Policy

## Supported Versions

Security updates are applied to the `main` branch and the latest `0.1.x` release.

| Version | Supported |
| ------- | :-------: |
| `main`  |    ✅     |
| `0.1.x` |    ✅     |

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Report vulnerabilities privately via GitHub Security Advisories:

- https://github.com/naradaagastyajiwanta/SocialMedia-MCP/security/advisories/new

Include as much detail as possible (affected component, reproduction steps, and potential impact). We aim to acknowledge reports within **72 hours** and share a remediation timeline once reproduced.

## Operator Security Checklist

Because **SocialMedia-MCP** holds OAuth tokens and can publish publicly on connected accounts, self-hosted operators should follow these safeguards:

1. **Treat `/mcp/<MCP_PATH_TOKEN>` as a password.** Never expose it in client logs, screenshots, or nginx access logs.
2. **Back up `TOKEN_ENC_KEY` separately from `social.db`.** Without `TOKEN_ENC_KEY`, stored OAuth tokens cannot be decrypted.
3. **Never commit secrets or runtime data.** Keep `.env`, `*.db*`, `data/`, and `backups/` out of version control (enforced by `.gitignore` and CI).
4. **Rotate leaked secrets immediately.** If `MCP_PATH_TOKEN` or an app secret is exposed, rotate it in `.env`, restart the server, and revoke any leaked OAuth tokens at the platform developer portal.
