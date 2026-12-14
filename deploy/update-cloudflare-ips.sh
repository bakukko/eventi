#!/bin/sh
# Scarica gli IP ufficiali di Cloudflare e rigenera lo snippet Nginx (eseguire con sudo)
set -e
OUT=/etc/nginx/snippets/cloudflare-realip.conf
TMP=$(mktemp)
{
  echo "# generato da update-cloudflare-ips.sh il $(date -I)"
  for ip in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do echo "set_real_ip_from $ip;"; done
  echo "real_ip_header CF-Connecting-IP;"
  echo "real_ip_recursive on;"
} > "$TMP"
grep -q set_real_ip_from "$TMP" && mv "$TMP" "$OUT" && nginx -t && systemctl reload nginx
