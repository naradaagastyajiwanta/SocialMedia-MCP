#!/usr/bin/env bash
# nginx + TLS setup for social-mcp. Safe to run again after the template changes. Run with sudo:
#   sudo CERTBOT_EMAIL=you@example.com bash deploy/install-nginx.sh <your-domain>
# Prerequisite: a DNS record for <your-domain> pointing at this server.
set -euo pipefail
DOMAIN="${1:?Usage: sudo CERTBOT_EMAIL=you@example.com bash deploy/install-nginx.sh <your-domain>}"
SRC="$(cd "$(dirname "$0")" && pwd)/nginx.conf.example"
DEST="/etc/nginx/sites-available/${DOMAIN}.conf"
BACKUP=""

# Keep the current (certbot-edited) file so a failed test can be rolled back.
if [ -f "$DEST" ]; then
  BACKUP="${DEST}.bak.$(date +%Y%m%d%H%M%S)"
  cp -p "$DEST" "$BACKUP"
fi
rollback() {
  if [ -n "$BACKUP" ]; then cp -p "$BACKUP" "$DEST"; nginx -t && systemctl reload nginx || true; fi
  echo "FAILED: previous nginx config restored (${BACKUP:-none})." >&2
}
trap rollback ERR

install -m 644 "$SRC" "$DEST"
sed -i "s/social\.example\.com/${DOMAIN}/g" "$DEST"
ln -sf "$DEST" "/etc/nginx/sites-enabled/${DOMAIN}.conf"
nginx -t
systemctl reload nginx

if [ -d "/etc/letsencrypt/live/${DOMAIN}" ]; then
  # The certificate already exists: only put the SSL blocks back into the fresh template.
  certbot install --nginx --cert-name "$DOMAIN" --non-interactive --redirect
else
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect -m "${CERTBOT_EMAIL:?set CERTBOT_EMAIL}"
fi
nginx -t
systemctl reload nginx
trap - ERR
echo "OK: https://${DOMAIN}/healthz  (backup of the previous config: ${BACKUP:-none})"
