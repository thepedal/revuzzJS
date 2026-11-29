#!/usr/bin/env bash
# Install MediaMTX + nginx + a Let's Encrypt certificate on Debian, for streaming
# ReVuzzJS from OBS to remote viewers. Run it from this folder:
#
#   sudo ./setup.sh [hostname] [email]
#   sudo ./setup.sh mtx.colonycollapse.net you@example.org
#
#   hostname  the name viewers type; DNS must already point it at this server.
#             Default: mtx.colonycollapse.net
#   email     optional; Let's Encrypt sends certificate expiry warnings there.
#
# At the end it prints the settings to enter in OBS, including the publish password.
# The password is shown only on the first run, because only its hash is stored.
#
# Safe to run again (to update the files, or MediaMTX itself with
# MEDIAMTX_VERSION=v1.x.y). It keeps an existing /etc/mediamtx/mediamtx.yml, and with
# it the publish password and any edits you made there.

# Stop at the first error (-e), on any unset variable (-u), and if any command in a
# pipeline fails (pipefail), instead of carrying on half-installed.
set -euo pipefail

HOST="${1:-mtx.colonycollapse.net}"
EMAIL="${2:-}"
MEDIAMTX_VERSION="${MEDIAMTX_VERSION:-v1.21.4}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# The hostname written into the template files in this folder. It is replaced with
# HOST when they are installed, so the same files work for any domain.
TEMPLATE_HOST="mtx.colonycollapse.net"

[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }

# --- 1. Packages: nginx (web server), certbot (Let's Encrypt client), and tools. ---
echo "==> packages"
apt-get update -q
apt-get install -y -q nginx certbot curl openssl ca-certificates tar

# --- 2. MediaMTX: a single program, downloaded from its GitHub releases. ---
echo "==> MediaMTX ${MEDIAMTX_VERSION}"
case "$(dpkg --print-architecture)" in
  amd64) ARCH=amd64 ;;
  arm64) ARCH=arm64 ;;
  armhf) ARCH=armv7 ;;
  *) echo "unsupported architecture $(dpkg --print-architecture)" >&2; exit 1 ;;
esac
# Download into a temporary folder, deleted again when the script exits.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/mediamtx.tar.gz" \
  "https://github.com/bluenviron/mediamtx/releases/download/${MEDIAMTX_VERSION}/mediamtx_${MEDIAMTX_VERSION}_linux_${ARCH}.tar.gz"
tar -xzf "$TMP/mediamtx.tar.gz" -C "$TMP" mediamtx
install -m 0755 "$TMP/mediamtx" /usr/local/bin/mediamtx

# A system user with no login and no home folder, for the service to run as.
id mediamtx >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin mediamtx

# --- 3. Config. Readable only by root and the mediamtx user. ---
echo "==> /etc/mediamtx/mediamtx.yml"
install -d -m 0750 -o root -g mediamtx /etc/mediamtx
PASS=""
if [[ -f /etc/mediamtx/mediamtx.yml ]]; then
  echo "    exists, keeping it (and its publish password)"
else
  # A random 20-odd character password. Only its sha256 hash goes into the config.
  PASS="$(openssl rand -base64 18 | tr -d '/+=')"
  HASH="$(printf '%s' "$PASS" | openssl dgst -binary -sha256 | openssl base64)"
  sed -e "s|PUBLISH_PASS_HASH|${HASH}|" -e "s|${TEMPLATE_HOST}|${HOST}|g" \
    "$HERE/mediamtx.yml" > /etc/mediamtx/mediamtx.yml
  chown root:mediamtx /etc/mediamtx/mediamtx.yml
  chmod 0640 /etc/mediamtx/mediamtx.yml
fi

# --- 4. systemd service: start MediaMTX now and at every boot. ---
install -m 0644 "$HERE/mediamtx.service" /etc/systemd/system/mediamtx.service
systemctl daemon-reload
systemctl enable mediamtx >/dev/null
systemctl restart mediamtx

# --- 5. The viewer page, and the folder certbot uses for its domain check. ---
echo "==> viewer page"
install -d /var/www/revuzz /var/www/certbot
install -m 0644 "$HERE/www/index.html" /var/www/revuzz/index.html

# --- 6. nginx and the HTTPS certificate. ---
# nginx refuses to start with a site that names a certificate file that doesn't exist
# yet. So on the first run: serve a port-80-only site, let certbot prove the domain
# through it, then install the full site.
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
  # --deploy-hook reloads nginx whenever certbot.timer renews the certificate later.
  certbot certonly --webroot -w /var/www/certbot -d "$HOST" \
    --agree-tos --non-interactive "${ACCOUNT[@]}" \
    --deploy-hook "systemctl reload nginx"
fi
# The full site: https, the viewer page and the proxy to MediaMTX.
sed "s|${TEMPLATE_HOST}|${HOST}|g" "$HERE/nginx/${TEMPLATE_HOST}.conf" > "$SITE"
nginx -t
systemctl reload nginx

# --- 7. Firewall. 80/443 for the web, 8189 for the WebRTC audio and video. ---
if command -v ufw >/dev/null 2>&1; then
  echo "==> ufw"
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 8189/udp
  ufw allow 8189/tcp
else
  echo "==> no ufw found. Open 80/tcp, 443/tcp, 8189/udp and 8189/tcp in your firewall."
fi

# --- 8. What to type into OBS. ---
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
