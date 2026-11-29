# Streaming ReVuzzJS with MediaMTX

This folder sets up a self-hosted stream so other people can watch the visuals and hear ReBuzz
from anywhere, with no third-party service in the path:

```
Windows PC                                         Debian server (mtx.colonycollapse.net)
ReBuzz ──audio──┐                                  ┌───────────────────────────────────────┐
                ├─> OBS ──WHIP (HTTPS)──────────>  │ nginx :443 ──> MediaMTX                │
ReVuzzJS page ──┘   (H.264 + Opus)                 │   127.0.0.1:8889 WebRTC signalling     │
(localhost:8080)                                   │   127.0.0.1:8888 HLS                   │
                                                   │   :8189 udp/tcp WebRTC media (public)  │
                                                   └───────────────────────────────────────┘
                                                        │
                    viewers' browsers <─────────────────┘
                    https://mtx.colonycollapse.net/
                    WebRTC, under a second behind; HLS fallback, a few seconds behind
```

OBS publishes over WHIP (WebRTC), so the video is H.264 and the audio Opus all the way from OBS to the
viewer, with no transcoding on the server. MediaMTX repackages the same stream as HLS for the fallback.

| File | Goes to | What it is |
|---|---|---|
| `mediamtx.yml` | `/etc/mediamtx/mediamtx.yml` | MediaMTX config: one path, `revuzz`, anyone may watch, only `obs` may publish |
| `mediamtx.service` | `/etc/systemd/system/mediamtx.service` | systemd unit, runs as the `mediamtx` user with sandboxing |
| `nginx/mtx.colonycollapse.net.conf` | `/etc/nginx/sites-available/` | TLS, the viewer page, and proxying to MediaMTX |
| `www/index.html` | `/var/www/revuzz/index.html` | viewer page: the WebRTC player, with a link to switch to HLS |
| `setup.sh` | run it | does all of the below |

## 1. Server

You need: Debian 12 or newer, root, and DNS for `mtx.colonycollapse.net` pointing at the server
(an A record to 80.87.129.125; add an AAAA record too if the server has IPv6). Check DNS has
reached the outside world with `getent hosts mtx.colonycollapse.net` before you start, because
Let's Encrypt needs it.

Clone the repo on the server and run the script:

```bash
ssh you@mtx.colonycollapse.net
git clone https://github.com/thepedal/revuzzJS.git
cd revuzzJS/deploy/mediamtx
sudo ./setup.sh mtx.colonycollapse.net you@example.org   # email for certificate expiry notices; optional
```

If you copy the folder from a Windows checkout made before `.gitattributes` was added, the files
may have Windows line endings and the script fails with `bash\r: No such file or directory`.
Strip them first: `sed -i 's/\r$//' setup.sh mediamtx.yml mediamtx.service nginx/*.conf www/index.html`.

It ends by printing the OBS settings, including the publish password. **Copy the password then**:
only its hash is stored, so it is not shown again. (To set a new one, see the comment at the top of
`mediamtx.yml`.)

What the script does, in case you would rather do it by hand:

1. `apt install nginx certbot curl openssl`.
2. Downloads the MediaMTX release (`MEDIAMTX_VERSION`, default v1.21.4, amd64/arm64/armv7) to
   `/usr/local/bin/mediamtx` and creates a `mediamtx` system user.
3. Writes `/etc/mediamtx/mediamtx.yml` with a random publish password (as a sha256 hash), mode 0640.
   If the file already exists it is left alone, so running the script again keeps your password and
   any edits.
4. Installs and starts the systemd unit.
5. Copies the viewer page to `/var/www/revuzz/`.
6. If there is no certificate yet: serves port 80 only, gets one with `certbot certonly --webroot`,
   and registers a hook that reloads nginx on renewal. Debian's `certbot.timer` renews it.
7. Installs the full nginx site and reloads nginx.
8. Opens the ports in `ufw` if ufw is installed.

To upgrade MediaMTX later: `sudo MEDIAMTX_VERSION=v1.x.y ./setup.sh mtx.colonycollapse.net`.

### Ports

| Port | Protocol | Who uses it |
|---|---|---|
| 80 | TCP | Let's Encrypt, and the redirect to HTTPS |
| 443 | TCP | viewer page, WebRTC signalling (WHIP from OBS, WHEP to viewers), HLS |
| 8189 | UDP | WebRTC media to viewers and from OBS. This carries the stream. |
| 8189 | TCP | WebRTC media for viewers on networks that block UDP |

8888 and 8889 listen on localhost only, behind nginx. RTSP, RTMP, SRT, MoQ, the API and metrics are
switched off. If you don't use ufw, open the four ports in whatever firewall you do use, including
any firewall in your hosting provider's control panel.

If the server is behind NAT (its public address isn't on one of its own interfaces), forward 8189
UDP and TCP to it. `webrtcAdditionalHosts` already tells viewers to use `mtx.colonycollapse.net`.

### Checking it

```bash
systemctl status mediamtx
journalctl -u mediamtx -f        # shows OBS connecting and each viewer session
```

https://mtx.colonycollapse.net/ should load the page and wait for the stream.

## 2. OBS on the Windows PC

Needs OBS Studio 30 or newer (for WHIP).

### Stream

**Settings > Stream**

- Service: **WHIP**
- Server: `https://mtx.colonycollapse.net/revuzz/whip`
- Bearer Token: `obs:<password from setup.sh>`

### Output

**Settings > Output**, Output Mode **Advanced**, Streaming tab:

- Video Encoder: **NVIDIA NVENC H.264** if you have an NVIDIA card, **AMD HW H.264** or
  **QuickSync H.264** otherwise, or **x264**. Not HEVC or AV1: browsers' WebRTC support for those
  is patchy.
- Rate Control: **CBR**
- Bitrate: **6000 Kbps** for 1080p60, **3500 Kbps** for 720p60. The wireframes and particles are
  hard to compress, so don't go much lower at 60 fps.
- Keyframe Interval: **1 s** (viewers who join, and the HLS fallback, wait for a keyframe)
- Profile: **baseline** (the safest for Firefox and Safari). On NVENC, set **Max B-frames 0**
  (or Look-ahead off, Psycho Visual Tuning off); on x264 use Tune **zerolatency**. WebRTC
  doesn't carry B-frames.

Audio: with WHIP, OBS encodes Opus by itself. Set the audio bitrate to 160 or 192 in the Audio tab.

**Settings > Video**: Base and Output resolution 1920x1080 (or 1280x720), **60** FPS.

Each viewer gets their own copy of the stream from the server, so the server needs about
bitrate × viewers of upload (6 Mbit/s × 10 viewers = 60 Mbit/s). Your home connection only sends one
copy.

### Sources

Run `npm start` as usual, then add:

1. **Browser** source
   - URL: `http://localhost:8080/#tunnel` (or `#shader`, `#terrain`)
   - Width 1920, Height 1080 (match the canvas size to the output)
   - Leave **Shutdown source when not visible** off, so routing doesn't reset when you switch scenes.
   - Right-click the source, **Interact**, and press `H` to hide the panel. All the page's keys
     (`N`, `P`, `1`–`9` ...) work in the Interact window.
   - OBS's browser has its own storage, separate from Chrome's, so it starts with no presets. Use
     **export all** in Chrome and **import…** in the Interact window to bring them across.

   Or, to keep using Chrome as you do now: a **Window Capture** of the Chrome window (Capture
   Method "Windows 10 (1903 and up)"), with Chrome in fullscreen (`F`) and the panel hidden.

2. **Application Audio Capture** source, Window: ReBuzz. This takes only ReBuzz's audio, not system
   sounds. (Or use **Desktop Audio**, in Settings > Audio, if ReBuzz plays through an ASIO driver
   that application capture can't see; then route the ASIO output to a Windows device.) Mute the mic
   in the Audio Mixer.

The visuals are driven by OSC sent from ReBuzz, and OBS captures both on the same PC, so they reach
viewers together. If you notice the beat flash and the sound drifting apart, adjust the ReBuzz
source's **Sync Offset** in Advanced Audio Properties.

Press **Start Streaming**. `journalctl -u mediamtx -f` on the server shows
`[WebRTC] [session …] is publishing to path 'revuzz'`.

## 3. Viewers

Send people https://mtx.colonycollapse.net/. Browsers block sound on autoplay until the viewer
clicks, so the page asks them to click the video. If it stays black, **Not playing? Try HLS** at the
bottom switches to HLS, which goes over plain HTTPS and works on networks that block WebRTC.

Direct links: `https://mtx.colonycollapse.net/revuzz/` (WebRTC player on its own),
`https://mtx.colonycollapse.net/hls/revuzz/` (HLS player), and
`https://mtx.colonycollapse.net/hls/revuzz/index.m3u8` for VLC or mpv.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| OBS: "Failed to connect", server log says `authentication failed` | Bearer Token wrong. It is `obs:` followed by the password. |
| OBS: no WHIP in the Service list | OBS older than 30. |
| OBS fails to connect, but the server log shows the session created (no auth error) | UDP 8189 blocked inbound on the server. OBS sends its media there too. |
| Page loads, player spins forever, HLS works | UDP and TCP 8189 blocked (server or provider firewall), or NAT without the forward. |
| Video plays, no sound | The viewer hasn't clicked yet, or the Application Audio Capture source picked the wrong window. |
| Blocky picture in busy scenes | Raise the bitrate, or drop to 720p60 at the same bitrate. |
| certbot fails | DNS not pointing at the server yet, or port 80 closed. |
