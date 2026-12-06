#!/usr/bin/env bash
# One-time nginx + TLS setup for social-mcp. Run with sudo:  sudo bash deploy/install-nginx.sh
# Prerequisite: a DNS record for social.najworks.com pointing at this server (Cloudflare, DNS only or proxied).
set -euo pipefail
DOMAIN="${1:-social.najworks.com}"
SRC="$(cd "$(dirname "$0")" && pwd)/nginx.social.najworks.com.conf"
DEST="/etc/nginx/sites-available/${DOMAIN}.conf"

install -m 644 "$SRC" "$DEST"
sed -i "s/social\.najworks\.com/${DOMAIN}/g" "$DEST"
ln -sf "$DEST" "/etc/nginx/sites-enabled/${DOMAIN}.conf"
nginx -t
systemctl reload nginx
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect -m "${CERTBOT_EMAIL:?set CERTBOT_EMAIL}"
nginx -t && systemctl reload nginx
echo "OK: https://${DOMAIN}/healthz"
