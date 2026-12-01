#!/usr/bin/env bash
# Put https in front of a ReVuzzJS bridge that reaches this server through an SSH tunnel, so
# people can open its /watch page from anywhere. Run it from this folder, on the server:
#
#   sudo ./setup.sh [hostname] [email]
#   sudo ./setup.sh watch.colonycollapse.net you@example.org
#
#   hostname  the name viewers type; DNS must already point it at this server.
#             Default: watch.colonycollapse.net
#   email     optional; Let's Encrypt sends certificate expiry warnings there.
#
# It installs nginx and certbot if they are missing, gets a certificate, and adds one nginx
# site. It does not touch other sites (the MediaMTX one from ../mediamtx keeps working), and
# opens no ports beyond 80 and 443. Safe to run again.

set -euo pipefail

HOST="${1:-watch.colonycollapse.net}"
EMAIL="${2:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE_HOST="watch.colonycollapse.net"

[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }

echo "==> packages"
apt-get update -q
apt-get install -y -q nginx certbot

echo "==> offline page"
install -d /var/www/revuzz-watch /var/www/certbot
install -m 0644 "$HERE/www/offline.html" /var/www/revuzz-watch/offline.html

# nginx won't start with a site whose certificate doesn't exist yet, so on the first run serve
# port 80 only, let certbot prove the domain through it, then install the full site.
echo "==> nginx + certificate for ${HOST}"
SITE="/etc/nginx/sites-available/${HOST}"
ln -sf "$SITE" "/etc/nginx/sites-enabled/${HOST}"
if [[ ! -f "/etc/letsencrypt/live/${HOST}/fullchain.pem" ]]; then
  cat > "$SITE" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${HOST};
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
}
NGINX
  nginx -t
  systemctl reload nginx
  if [[ -n "$EMAIL" ]]; then ACCOUNT=(--email "$EMAIL"); else ACCOUNT=(--register-unsafely-without-email); fi
  certbot certonly --webroot -w /var/www/certbot -d "$HOST" \
    --agree-tos --non-interactive "${ACCOUNT[@]}" \
    --deploy-hook "systemctl reload nginx"
fi
sed "s|${TEMPLATE_HOST}|${HOST}|g" "$HERE/nginx/${TEMPLATE_HOST}.conf" > "$SITE"
nginx -t
systemctl reload nginx

if command -v ufw >/dev/null 2>&1; then
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

echo
echo "Done. Viewers: https://${HOST}/"
echo "It says \"Not live right now\" until the tunnel from the Windows PC is up:"
echo "  ssh -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 127.0.0.1:8090:localhost:8080 <you>@${HOST}"
