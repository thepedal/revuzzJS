# Watching ReVuzzJS from anywhere, without video

This puts the bridge's `/watch` page (sound and picture in step, drawn in the viewer's own browser)
on the internet through a server you run, with https:

```
Windows PC                                      Debian server
ReVuzzJS app (bridge, port 8080) <══WireGuard link══ relay ──────┐
        10.77.0.2                      10.77.0.1  ^             nginx :443 <── viewers
                                                  └─ file cache ─┘   https://watch.colonycollapse.net/
```

The PC and the server are joined by a private WireGuard link that is set up once, comes up by
itself when either machine starts, and finds its way back after sleep, a Wi-Fi drop or a change of
network. Going live is then just opening the app. The PC dials out to the server; nothing is opened
on your router, and on the PC only the server can reach the page port. The PC sends the sound and
data **once**: a small relay on the server (`relay.mjs`, the `revuzz-relay` service) hands that one
stream on to every viewer, and nginx keeps a copy of each file of the page and the project after the
first viewer fetched it. So an audience of hundreds costs your upload the same as one viewer. On the
server only nginx faces viewers, and it lets them read the page and the stream and nothing else.

## Once: the server

1. **DNS**: add an A record for `watch.colonycollapse.net` pointing at the server (the same address
   as `mtx.colonycollapse.net`). Wait until `getent hosts watch.colonycollapse.net` on the server
   shows it.
2. On the server, in the clone of this repo:

   ```bash
   cd revuzzJS && git pull
   cd deploy/watch
   sudo ./setup.sh watch.colonycollapse.net you@example.org
   ```

   Both arguments are optional (the email is for Let's Encrypt's expiry warnings). It adds one nginx
   site, a certificate and the relay service, and leaves the MediaMTX site alone. It ends with
   `relay: running`.
3. The link to the PC:

   ```bash
   sudo ./wireguard.sh
   ```

   It installs WireGuard, opens its one UDP port (51820), lets the PC's answers in through this
   server's firewall, points the relay and nginx at the PC's address on the link, and prints a block of config for the PC and one PowerShell line. Keep that
   output for the next part. Running it again prints the same again and changes nothing.

   If your server's provider has its own firewall in front of the machine, allow UDP 51820 in
   there too.

   **A server with Shorewall.** Shorewall drops traffic on a link it has not been told about, the
   PC's answers included, so `curl` to the PC hangs although the link is up. `wireguard.sh` sees
   Shorewall and prints these lines too. Add them once (zone names other than `wg` are yours to
   keep: `net` below stands for your internet zone):

   ```
   # /etc/shorewall/zones
   wg      ipv4

   # /etc/shorewall/interfaces     ("optional": Shorewall starts whether or not the link is up)
   wg      revuzz      optional

   # /etc/shorewall/policy         (above the last "all all" line)
   $FW     wg      ACCEPT
   wg      all     DROP

   # /etc/shorewall/rules          (if WireGuard's port is not open yet)
   ACCEPT  net     $FW     udp     51820
   ```

   ```bash
   sudo shorewall check && sudo shorewall reload
   ```

   The server may then open connections to the PC and hear the answers; the PC may open none to
   the server. If your `interfaces` file has no `?FORMAT 2` line at its top, it is in the older
   layout and the line is `wg  revuzz  detect  optional`. On other servers the script adds the one
   firewall rule this needs by itself, along with the link.

Steps 2 and 3 also install a newer version over an older one: run them again after a `git pull`, in
either order.

`https://watch.colonycollapse.net/` now says "Not live right now".

## Once: the PC

1. Install [WireGuard for Windows](https://www.wireguard.com/install/). There is nothing to do in
   its window.
2. In the ReVuzzJS app (0.4.0 or newer), under **Server link**, press **Set up…**, paste the block
   `wireguard.sh` printed between its two dashed lines, and press **Install**. Windows asks once
   for administrator rights. The app adds the tunnel to WireGuard and one firewall rule that lets
   the server, and only the server, reach the app's page port.

   The pane now says **on · 10.77.0.2**, and the link stays on from then, across restarts, with
   nothing to start by hand. It carries only traffic between the PC and the server's private
   address: your other traffic does not go through it.
3. Check, on the server, with the ReVuzzJS app open on the PC:

   ```bash
   sudo wg show revuzz                                                       # latest handshake: a few seconds ago
   curl -s -o /dev/null -w '%{http_code}\n' http://10.77.0.2:8080/watch      # 200
   ```

The same by hand, without the app's help: in WireGuard's window click the arrow beside **Add
Tunnel**, choose **Add empty tunnel…**, name it `revuzz`, replace what is in the box with the
block, **Save** and **Activate**; then, in PowerShell opened as administrator, paste the
`New-NetFirewallRule` line `wireguard.sh` printed. The app's pane shows a link made this way too.

If `wg show` has no "latest handshake" line, the PC is not getting through to the server: check the
tunnel is Active on the PC and that UDP 51820 is allowed in at the server. If the handshake is there
but `curl` hangs, run `curl.exe -s -o NUL -w "%{http_code}\n" http://10.77.0.2:8080/watch` on the PC:
if that prints 200, the server's own firewall is dropping the PC's answers (with Shorewall, see
"A server with Shorewall" above). Otherwise it is Windows Firewall on the PC: check the firewall rule from step 2, and in **Windows Defender Firewall
with Advanced Security > Inbound Rules** look for a rule named ReVuzzJS (or Electron) with a red
"block" sign, which Windows adds if its "allow this app?" question was once cancelled, and delete it.
If `curl` says "connection refused", the link is fine and the app is closed.

To make the key pair on the PC instead, so that its private key never leaves it (by hand only;
the app takes the whole block): add the empty tunnel first without pasting anything, copy the **Public key** shown above the box, run
`sudo ./wireguard.sh <that key>` on the server, and paste everything from its block except the
`PrivateKey` line, which you leave as WireGuard wrote it.

## Each time: go live from the PC

1. Start the ReVuzzJS app, open **Sound sender…** and press **Start**.
2. Viewers open `https://watch.colonycollapse.net/` and click once for sound.

Close the app to go off air.

## Without WireGuard: an SSH tunnel

Before the WireGuard link, the PC reached the server with an SSH tunnel started by hand each time.
It still works on a server where `wireguard.sh` has not been run (or after
`sudo ./wireguard.sh --remove`). In a terminal on the PC, with your own server login:

```
ssh you@watch.colonycollapse.net "pkill -u you -x -f 'sshd: you'" ; ssh -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 127.0.0.1:8090:localhost:8080 you@watch.colonycollapse.net
```

That is one line, with your login in place of each `you`. The first half ends any tunnel of yours
still on the server: one left running in another window, or one that was not closed cleanly, keeps
holding port 8090, and the next then fails with "remote port forwarding failed for listen port
8090". It leaves your ordinary logged-in sessions alone. The second half is the tunnel: it prints
nothing and stays running; Ctrl+C goes off air.

## Good to know

- Your PC's upload carries one stream, about 100 KB/s (0.8 Mbit/s), while at least one person is
  watching and nothing while nobody is, plus each file of the project once. The server sends that
  much to every viewer: 100 viewers are about 80 Mbit/s of the server's bandwidth.
- The app's "watching" count is the audience on the server (from app version 0.3.0; an older app
  shows 1, for the relay).
- Tested with 600 viewers at once on a 4-core machine with the server's stock nginx settings. Far
  beyond that, nginx's `worker_connections` (768 per core on Debian, two used per viewer) is the
  first limit to raise, in `/etc/nginx/nginx.conf`. The relay itself turns viewers away past 2000
  (`--max` in `/etc/systemd/system/revuzz-relay.service`).
- `…/watch?delay=2` holds sound and picture back two seconds instead of one, for viewers on a poor
  connection.
- Viewers cannot reach the sound sender, the undelayed data, or anything that changes the app: nginx
  answers 404 for those and 405 for anything but reading, the relay only reads from the bridge and
  ignores whatever a viewer sends, and the bridge itself refuses a sender that arrives through a
  proxy.
- If the PC drops off mid-show (sleep, Wi-Fi), viewers stay on the page with the picture standing
  still, and carry on by themselves when it is back, with nothing to restart on either end. The
  relay notices within about ten seconds. Someone opening the page meanwhile sees "Not live right
  now", after a wait of about five seconds.
- Over the link the server can read what a viewer can and no more: the sound sender only answers
  the PC itself, and the app's controls are not on the page port at all.
- A change of project, shader or image reaches viewers at once (its address changes). A video
  replaced on the PC under the same file name can take up to ten minutes to reach viewers, as the
  server keeps videos that long; so can a new app version's three.js.
- If the page port in the app is not 8080, run `sudo PC_PORT=<port> ./wireguard.sh` on the server,
  and on the PC press **Set up again…** in the app's Server link pane (it says so when the port
  has moved) or use the PowerShell line the script prints. With an SSH tunnel, change the `8080`
  in the ssh command.
- The link uses the private addresses 10.77.0.1 (server) and 10.77.0.2 (PC) and UDP port 51820. If
  either clashes with something of yours: `sudo WG_NET=10.99.0 WG_PORT=51900 ./wireguard.sh`.

## Looking at the server

```bash
sudo wg show revuzz                      # the link: "latest handshake" says when the PC was last heard
systemctl status revuzz-relay            # is the relay running
journalctl -u revuzz-relay -f            # viewers coming and going, the bridge connecting
curl -s 127.0.0.1:8091/relay/health      # {"viewers":12,"bridge":true,...}
sudo rm -rf /var/cache/nginx/revuzz-watch/* && sudo systemctl reload nginx   # forget every kept file
```
