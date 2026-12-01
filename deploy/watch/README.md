# Watching ReVuzzJS from anywhere, without video

This puts the bridge's `/watch` page (sound and picture in step, drawn in the viewer's own browser)
on the internet through a server you run, with https:

```
Windows PC                                   Debian server
ReVuzzJS app (bridge, port 8080) ──SSH tunnel──> 127.0.0.1:8090 <── relay ──┐
                                                       ^                   nginx :443 <── viewers
                                                       └──── file cache ───┘   https://watch.colonycollapse.net/
```

The PC connects out to the server; nothing is opened on the PC or your router. The PC sends the
sound and data **once**: a small relay on the server (`relay.mjs`, the `revuzz-relay` service) hands
that one stream on to every viewer, and nginx keeps a copy of each file of the page and the project
after the first viewer fetched it. So an audience of hundreds costs your upload the same as one
viewer. On the server only nginx faces the internet, and it lets viewers read the page and the
stream and nothing else.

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

The same three lines install a newer version over an older one (the first version had no relay):
run them again after a `git pull`. Nothing changes on the PC.

`https://watch.colonycollapse.net/` now says "Not live right now".

## Each time: go live from the PC

1. Start the ReVuzzJS app, open **Sound sender…** and press **Start**.
2. In a terminal (Windows has `ssh` built in), with your own server login:

   ```
   ssh -N -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -R 127.0.0.1:8090:localhost:8080 you@watch.colonycollapse.net
   ```

   It prints nothing and stays running: that is the tunnel. Close it (Ctrl+C) to go off air.
3. Viewers open `https://watch.colonycollapse.net/` and click once for sound.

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
- If the tunnel drops mid-show, viewers stay on the page with the picture standing still, and carry
  on by themselves when it is back. Someone opening the page meanwhile sees "Not live right now".
- A change of project, shader or image reaches viewers at once (its address changes). A video
  replaced on the PC under the same file name can take up to ten minutes to reach viewers, as the
  server keeps videos that long; so can a new app version's three.js.
- If the page port in the app is not 8080, change the `8080` in the ssh command to match.

## Looking at the server

```bash
systemctl status revuzz-relay            # is the relay running
journalctl -u revuzz-relay -f            # viewers coming and going, the bridge connecting
curl -s 127.0.0.1:8091/relay/health      # {"viewers":12,"bridge":true,...}
sudo rm -rf /var/cache/nginx/revuzz-watch/* && sudo systemctl reload nginx   # forget every kept file
```
