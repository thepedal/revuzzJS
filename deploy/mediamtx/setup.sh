#!/usr/bin/env bash
# Install MediaMTX + nginx + a Let's Encrypt certificate on Debian, for streaming
# ReVuzzJS from OBS to remote viewers. Run from this folder as root:
#
#   sudo ./setup.sh mtx.colonycollapse.net you@example.org
#
# The email is for Let's Encrypt expiry notices and may be left out.
# Safe to run again: it upgrades MediaMTX to MEDIAMTX_VERSION and refreshes the
# unit, nginx site and viewer page, but keeps an existing /etc/mediamtx/mediamtx.yml
# (and so the publish password).
set -euo pipefail

HOST="${1:-mtx.colonycollapse.net}"
EMAIL="${2:-}"
MEDIAMTX_VERSION="${MEDIAMTX_VERSION:-v1.21.4}"
HERE="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE_HOST="mtx.colonycollapse.net"

[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }

echo "==> packages"
apt-get update -q
apt-get install -y -q nginx certbot curl openssl ca-certificates tar

echo "==> MediaMTX ${MEDIAMTX_VERSION}"
case "$(dpkg --print-architecture)" in
  amd64) ARCH=amd64 ;;
  arm64) ARCH=arm64 ;;
  armhf) ARCH=armv7 ;;
  *) echo "unsupported architecture $(dpkg --print-architecture)" >&2; exit 1 ;;
esac
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/mediamtx.tar.gz" \
  "https://github.com/bluenviron/mediamtx/releases/download/${MEDIAMTX_VERSION}/mediamtx_${MEDIAMTX_VERSION}_linux_${ARCH}.tar.gz"
tar -xzf "$TMP/mediamtx.tar.gz" -C "$TMP" mediamtx
install -m 0755 "$TMP/mediamtx" /usr/local/bin/mediamtx

id mediamtx >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin mediamtx

echo "==> /etc/mediamtx/mediamtx.yml"
install -d -m 0750 -o root -g mediamtx /etc/mediamtx
PASS=""
if [[ -f /etc/mediamtx/mediamtx.yml ]]; then
  echo "    exists, keeping it (and its publish password)"
else
  PASS="$(openssl rand -base64 18 | tr -d '/+=')"
  HASH="$(printf '%s' "$PASS" | openssl dgst -binary -sha256 | openssl base64)"
  sed -e "s|PUBLISH_PASS_HASH|${HASH}|" -e "s|${TEMPLATE_HOST}|${HOST}|g" \
    "$HERE/mediamtx.yml" > /etc/mediamtx/mediamtx.yml
  chown root:mediamtx /etc/mediamtx/mediamtx.yml
  chmod 0640 /etc/mediamtx/mediamtx.yml
fi

install -m 0644 "$HERE/mediamtx.service" /etc/systemd/system/mediamtx.service
systemctl daemon-reload
systemctl enable mediamtx >/dev/null
systemctl restart mediamtx

echo "==> viewer page"
install -d /var/www/revuzz /var/www/certbot
install -m 0644 "$HERE/www/index.html" /var/www/revuzz/index.html

echo "==> nginx + certificate for ${HOST}"
SITE="/etc/nginx/sites-available/${HOST}"
ln -sf "$SITE" "/etc/nginx/sites-enabled/${HOST}"
if [[ ! -f "/etc/letsencrypt/live/${HOST}/fullchain.pem" ]]; then
  # Port 80 only, until the certificate exists.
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
  echo "==> ufw"
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 8189/udp
  ufw allow 8189/tcp
else
  echo "==> no ufw found. Open 80/tcp, 443/tcp, 8189/udp and 8189/tcp in your firewall."
fi

echo
echo "Done. Viewers: https://${HOST}/"
echo "OBS > Settings > Stream:"
echo "  Service:      WHIP"
echo "  Server:       https://${HOST}/revuzz/whip"
if [[ -n "$PASS" ]]; then
  echo "  Bearer Token: obs:${PASS}"
  echo "(The password is shown only now. Only its hash is stored.)"
else
  echo "  Bearer Token: obs:<the password printed on the first run>"
fi
