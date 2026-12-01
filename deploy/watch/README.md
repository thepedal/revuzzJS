# Watching ReVuzzJS from anywhere, without video

This puts the bridge's `/watch` page (sound and picture in step, drawn in the viewer's own browser)
on the internet through a server you run, with https:

```
Windows PC                                   Debian server
ReVuzzJS app (bridge, port 8080) ──SSH tunnel──> 127.0.0.1:8090 <── nginx :443 <── viewers
                                                                    https://watch.colonycollapse.net/
```

The PC connects out to the server; nothing is opened on the PC or your router. On the server only
nginx faces the internet, and it lets viewers read the page and the stream and nothing else.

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
   site and a certificate, and leaves the MediaMTX site alone.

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

- Every viewer's stream comes from your PC, about 100 KB/s each (0.8 Mbit/s) of your upload, plus
  the project's shaders and images once when they join. Fine for a handful of people; a larger
  audience wants the server to fan the stream out itself, which is not built yet.
- `…/watch?delay=2` holds sound and picture back two seconds instead of one, for viewers on a poor
  connection.
- Viewers cannot reach the sound sender, the undelayed data, or anything that changes the app: nginx
  answers 404 for those and 405 for anything but reading, and the bridge itself refuses a sender
  that arrives through a proxy.
- Videos a project plays are fetched by each viewer from your PC too, so a project with large
  videos is heavy on your upload.
- If the page port in the app is not 8080, change the `8080` in the ssh command to match.
