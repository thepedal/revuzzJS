#!/usr/bin/env bash
# Put https in front of a ReVuzzJS bridge that this server reaches over a WireGuard link (see
# wireguard.sh) or an SSH tunnel, so people can open its /watch page from anywhere. Run it from
# this folder, on the server:
#
#   sudo ./setup.sh [hostname] [email]
#   sudo ./setup.sh watch.colonycollapse.net you@example.org
#
#   hostname  the name viewers type; DNS must already point it at this server.
#             Default: watch.colonycollapse.net
#   email     optional; Let's Encrypt sends certificate expiry warnings there.
#
# It installs nginx, certbot and Node.js if they are missing, gets a certificate, adds one nginx
# site, and installs the relay (relay.mjs) as the revuzz-relay service, which hands the stream on
# to every viewer so the PC sends it once. It does not touch other sites (the MediaMTX one from
# ../mediamtx keeps working), and opens no ports beyond 80 and 443. Safe to run again: that is
# also how a newer version of this folder is installed.

set -euo pipefail

HOST="${1:-watch.colonycollapse.net}"
EMAIL="${2:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE_HOST="watch.colonycollapse.net"
# Where the bridge is, as host:port. wireguard.sh writes the PC's address on the link here;
# without it, the bridge is expected at the server end of an SSH tunnel.
BRIDGE="127.0.0.1:8090"
[[ -s /etc/revuzz-watch/bridge ]] && BRIDGE="$(cat /etc/revuzz-watch/bridge)"

[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }

echo "==> packages"
apt-get update -q
apt-get install -y -q nginx certbot
# The relay needs Node.js 18 or newer and its WebSocket library; Debian 12 has both.
command -v node >/dev/null 2>&1 || apt-get install -y -q nodejs
apt-get install -y -q node-ws
NODE="$(command -v node)"
if ! "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
  echo "Node.js here is $("$NODE" -v); the relay needs 18 or newer (Debian 12 or later has it)." >&2
  exit 1
fi

echo "==> relay"
install -d /opt/revuzz-relay/node_modules
install -m 0644 "$HERE/relay.mjs" /opt/revuzz-relay/relay.mjs
ln -sfn /usr/share/nodejs/ws /opt/revuzz-relay/node_modules/ws
sed -e "s|/usr/bin/node|${NODE}|" -e "s|--upstream ws://[^ ]*/stream|--upstream ws://${BRIDGE}/stream|" \
  "$HERE/revuzz-relay.service" > /etc/systemd/system/revuzz-relay.service
systemctl daemon-reload
systemctl enable revuzz-relay
systemctl restart revuzz-relay

echo "==> offline page"
install -d /var/www/revuzz-watch /var/www/certbot /var/cache/nginx/revuzz-watch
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
sed -e "s|${TEMPLATE_HOST}|${HOST}|g" \
    -e "/^upstream revuzz_bridge/,/^}/ s|server [^;]*;|server ${BRIDGE};|" \
    "$HERE/nginx/${TEMPLATE_HOST}.conf" > "$SITE"
nginx -t
systemctl reload nginx

sleep 1
if systemctl is-active --quiet revuzz-relay; then
  echo "relay: running"
else
  echo "relay: NOT running. See: journalctl -u revuzz-relay -n 30" >&2
fi

if command -v ufw >/dev/null 2>&1; then
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

echo
echo "Done. Viewers: https://${HOST}/"
if [[ "$BRIDGE" == "127.0.0.1:8090" ]]; then
  echo "It says \"Not live right now\" until the PC is linked. Best: sudo ./wireguard.sh (once, then"
  echo "nothing to start by hand). Or an SSH tunnel from the PC each time:"
  echo "  ssh -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 127.0.0.1:8090:localhost:8080 <you>@${HOST}"
else
  echo "It reads from the PC at ${BRIDGE} over the WireGuard link, and says \"Not live right now\""
  echo "while the ReVuzzJS app is closed."
fi
