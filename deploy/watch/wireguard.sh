#!/usr/bin/env bash
# Link this server and the Windows PC with WireGuard, so the relay and nginx reach the ReVuzzJS
# bridge at the PC's private address and no SSH tunnel is needed. The link comes up at boot on both
# ends and finds its way back by itself after sleep, a Wi-Fi drop or a change of network. Run it
# from this folder, on the server:
#
#   sudo ./wireguard.sh                    set the link up and print the config for the PC
#   sudo ./wireguard.sh <PC public key>    the same, for a key pair made on the PC (the PC's
#                                          private key then never leaves it)
#   sudo ./wireguard.sh --remove           take the link down and go back to the SSH tunnel
#
# Settings, as environment variables, if the defaults clash with something:
#   WG_PORT=51820      the UDP port WireGuard listens on here (the one port this opens)
#   WG_NET=10.77.0     the link's private addresses: the server is .1, the PC is .2
#   PC_PORT=8080       the page port in the ReVuzzJS app
#   ENDPOINT=1.2.3.4   the address the PC dials; default: this server's own public address
#
# The link is called "revuzz" on both ends (/etc/wireguard/revuzz.conf here). It carries only
# traffic between the two private addresses: the PC's other traffic stays off it, and nothing is
# forwarded. Safe to run again: keys are kept, and the config for the PC is printed again.

set -euo pipefail

WG_PORT="${WG_PORT:-51820}"
WG_NET="${WG_NET:-10.77.0}"
PC_PORT="${PC_PORT:-8080}"
NAME="revuzz"
ETC="${WG_ETC:-/etc/wireguard}"                   # WG_ETC and STATE are only for testing
STATE="${STATE:-/etc/revuzz-watch}"
SERVER_IP="${WG_NET}.1"
PC_IP="${WG_NET}.2"

[[ $EUID -eq 0 ]] || { echo "run as root (sudo)" >&2; exit 1; }

# Point the installed relay and nginx site at the bridge's address ($1, as host:port). setup.sh
# does the same from the address kept in $STATE/bridge when it installs them.
repoint() {
  local addr="$1" changed=0 f
  f=/etc/systemd/system/revuzz-relay.service
  if [[ -f $f ]]; then
    sed -i "s|--upstream ws://[^ ]*/stream|--upstream ws://${addr}/stream|" "$f"
    systemctl daemon-reload
    systemctl restart revuzz-relay
    changed=1
  fi
  for f in /etc/nginx/sites-available/*; do
    if [[ ! -f $f ]] || ! grep -q '^upstream revuzz_bridge' "$f"; then continue; fi
    sed -i "/^upstream revuzz_bridge/,/^}/ s|server [^;]*;|server ${addr};|" "$f"
    changed=1
  done
  if [[ $changed -eq 1 ]] && command -v nginx >/dev/null 2>&1; then
    nginx -t
    systemctl reload nginx
  fi
  return 0
}

if [[ "${1:-}" == "--remove" ]]; then
  systemctl disable --now "wg-quick@${NAME}" 2>/dev/null || true
  rm -f "$ETC/${NAME}.conf" "$ETC/${NAME}-server.key" "$ETC/${NAME}-pc.key" "$ETC/${NAME}-pc.pub" "$STATE/bridge"
  repoint "127.0.0.1:8090"
  if command -v ufw >/dev/null 2>&1; then ufw delete allow "${WG_PORT}/udp" || true; fi
  echo "WireGuard link removed. The relay reads from the SSH tunnel again (127.0.0.1:8090)."
  exit 0
fi

PC_PUB_ARG="${1:-}"
if [[ -n "$PC_PUB_ARG" && ! "$PC_PUB_ARG" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
  echo "That does not look like a WireGuard public key (44 characters, ending in =)." >&2
  exit 1
fi

echo "==> packages"
if ! command -v wg >/dev/null 2>&1 || ! command -v wg-quick >/dev/null 2>&1; then
  apt-get update -q
  apt-get install -y -q wireguard-tools
fi

echo "==> keys"
umask 077
install -d -m 0700 "$ETC"
install -d -m 0755 "$STATE"
[[ -s "$ETC/${NAME}-server.key" ]] || wg genkey > "$ETC/${NAME}-server.key"
SERVER_PUB="$(wg pubkey < "$ETC/${NAME}-server.key")"
if [[ -n "$PC_PUB_ARG" ]]; then
  echo "$PC_PUB_ARG" > "$ETC/${NAME}-pc.pub"
  rm -f "$ETC/${NAME}-pc.key"
elif [[ ! -s "$ETC/${NAME}-pc.pub" ]]; then
  wg genkey > "$ETC/${NAME}-pc.key"
  wg pubkey < "$ETC/${NAME}-pc.key" > "$ETC/${NAME}-pc.pub"
fi
PC_PUB="$(cat "$ETC/${NAME}-pc.pub")"

# A firewall here that drops what it was not told to accept would also drop the PC's answers as
# they come in over the link. Accept those, and only those: answers to what this server asked the
# PC. The rule comes and goes with the link.
# Shorewall rebuilds every rule when it reloads, so there the link has to be named in its own
# files instead: this script prints the lines and leaves Shorewall's files alone.
HOOKS=""
SHOREWALL=0
if command -v shorewall >/dev/null 2>&1 || [[ -f /etc/shorewall/shorewall.conf ]]; then
  SHOREWALL=1
elif command -v iptables >/dev/null 2>&1; then
  RULE="INPUT -i %i -s ${PC_IP} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT"
  HOOKS="PostUp = iptables -C ${RULE} 2>/dev/null || iptables -I ${RULE}
PreDown = iptables -D ${RULE} 2>/dev/null || true"
fi

echo "==> the link (${NAME}: ${SERVER_IP} here, ${PC_IP} on the PC, UDP ${WG_PORT})"
cat > "$ETC/${NAME}.conf" <<CONF
# ReVuzzJS: the link to the Windows PC. Written by deploy/watch/wireguard.sh.
[Interface]
Address = ${SERVER_IP}/32
ListenPort = ${WG_PORT}
PrivateKey = $(cat "$ETC/${NAME}-server.key")
${HOOKS}

# The Windows PC. It dials in, so no address for it is needed here.
[Peer]
PublicKey = ${PC_PUB}
AllowedIPs = ${PC_IP}/32
CONF
umask 022

systemctl enable "wg-quick@${NAME}"
systemctl restart "wg-quick@${NAME}"
if command -v ufw >/dev/null 2>&1; then ufw allow "${WG_PORT}/udp"; fi

echo "==> relay and nginx read from ${PC_IP}:${PC_PORT}"
echo "${PC_IP}:${PC_PORT}" > "$STATE/bridge"
repoint "${PC_IP}:${PC_PORT}"
[[ -f /etc/systemd/system/revuzz-relay.service ]] ||
  echo "    (not installed yet: ./setup.sh will pick the address up when you run it)"

if [[ -z "${ENDPOINT:-}" ]]; then
  ENDPOINT="$(ip -4 -o route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
  [[ -n "$ENDPOINT" ]] || ENDPOINT="<this server's public address>"
fi
if [[ -s "$ETC/${NAME}-pc.key" ]]; then
  PC_KEY_LINE="PrivateKey = $(cat "$ETC/${NAME}-pc.key")"
else
  PC_KEY_LINE="PrivateKey = (keep the line WireGuard on the PC wrote here)"
fi

if [[ $SHOREWALL -eq 1 ]]; then
  cat <<OUT

This server runs Shorewall, which drops traffic on a link it has not been told about, the PC's
answers included. Tell it about the link, once (deploy/watch/README.md, "A server with Shorewall",
says the same with more words):

  /etc/shorewall/zones         add the line:   wg      ipv4
  /etc/shorewall/interfaces    add the line:   wg      ${NAME}      optional
  /etc/shorewall/policy        add, above the last "all all" line:
                                               \$FW     wg      ACCEPT
                                               wg      all     DROP
  /etc/shorewall/rules         if it is not there yet (use your internet zone's name for "net"):
                                               ACCEPT  net     \$FW     udp     ${WG_PORT}

  sudo shorewall check && sudo shorewall reload
OUT
fi

cat <<OUT

Done on the server. Now the PC, once:

Install WireGuard for Windows (https://www.wireguard.com/install/), then in the ReVuzzJS app,
under Server link, press "Set up...", paste everything between the lines, and press Install:

--------------------------------------------------------------
[Interface]
${PC_KEY_LINE}
Address = ${PC_IP}/32

[Peer]
PublicKey = ${SERVER_PUB}
Endpoint = ${ENDPOINT}:${WG_PORT}
AllowedIPs = ${SERVER_IP}/32
PersistentKeepalive = 25
--------------------------------------------------------------

That is all: the app adds the tunnel and the firewall rule, and the link stays on from then.

By hand instead: in WireGuard for Windows, Add Tunnel > Add empty tunnel..., name it ${NAME},
replace what is in the box with the block, Save, Activate. Then, in PowerShell opened as
administrator, let this server (and nothing else) reach the page port over the link:

   New-NetFirewallRule -DisplayName "ReVuzzJS viewers (WireGuard)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${PC_PORT} -RemoteAddress ${SERVER_IP}

Then check from here, with the ReVuzzJS app open on the PC:

   sudo wg show ${NAME}                                   # "latest handshake: ... seconds ago"
   curl -s -o /dev/null -w '%{http_code}\n' http://${PC_IP}:${PC_PORT}/watch     # 200
OUT
