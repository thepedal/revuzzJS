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

## Before you start

You need:

- **The Debian server** (Debian 12 or newer) with a login that can use `sudo`.
- **DNS**: an A record for `mtx.colonycollapse.net` pointing at the server (80.87.129.125). Add an
  AAAA record too if the server has IPv6. Let's Encrypt checks DNS from outside, so wait until
  `getent hosts mtx.colonycollapse.net` on the server shows the right address.
- **The Windows PC** you already run ReBuzz and ReVuzzJS on.

The whole setup is: install the server once (step 1), install and set up OBS once (steps 2 to 5),
then each time you want to go live, do step 6.

## Step 1. Install the server

Log in to the server and clone the repo there. Cloning on the server, instead of copying files from
Windows, avoids Windows line endings breaking the script.

```bash
ssh you@mtx.colonycollapse.net
sudo apt install -y git
git clone https://github.com/thepedal/revuzzJS.git
cd revuzzJS/deploy/mediamtx
sudo ./setup.sh mtx.colonycollapse.net you@example.org
```

Both arguments are optional. The hostname defaults to `mtx.colonycollapse.net`, and the email is
only for Let's Encrypt's certificate expiry warnings.

The script takes a minute or two. It ends like this:

```
Done. Viewers: https://mtx.colonycollapse.net/
OBS > Settings > Stream:
  Service:      WHIP
  Server:       https://mtx.colonycollapse.net/revuzz/whip
  Bearer Token: obs:Xy7...
```

**Copy the Bearer Token line now and keep it somewhere safe** (a password manager). It is the
password OBS uses to publish, and the server only keeps a hash of it, so it is never shown again.
If you lose it, see [Changing the publish password](#changing-the-publish-password).

Then open the firewall ports (the script does this for you if `ufw` is installed):

| Port | Protocol | What uses it |
|---|---|---|
| 80 | TCP | Let's Encrypt, and the redirect from http to https |
| 443 | TCP | the viewer page, OBS connecting (WHIP), viewers connecting (WHEP), HLS |
| 8189 | UDP | the audio and video themselves, both from OBS and to viewers |
| 8189 | TCP | the same, for viewers on networks that block UDP |

If your hosting provider has a firewall in its control panel, open the same four ports there too.
If the server sits behind a router (NAT), forward 8189 UDP and TCP to it.

Check it is running:

```bash
systemctl status mediamtx        # should say "active (running)"
```

Open https://mtx.colonycollapse.net/ in a browser. You should see a black player waiting for the
stream, with a padlock in the address bar.

<details>
<summary>What setup.sh does, step by step (if you'd rather do it by hand)</summary>

1. `apt install nginx certbot curl openssl`.
2. Downloads the MediaMTX release (`MEDIAMTX_VERSION`, default v1.21.4, amd64/arm64/armv7) to
   `/usr/local/bin/mediamtx` and creates a `mediamtx` system user to run it.
3. Writes `/etc/mediamtx/mediamtx.yml` with a random publish password (stored as a sha256 hash),
   readable only by root and the `mediamtx` user. If the file already exists it is left alone, so
   running the script again keeps your password and any edits.
4. Installs the systemd unit as `/etc/systemd/system/mediamtx.service`, enables it (starts at boot)
   and starts it.
5. Copies the viewer page to `/var/www/revuzz/index.html`.
6. If there is no certificate yet, it serves port 80 only, gets a certificate with
   `certbot certonly --webroot`, and registers a hook that reloads nginx after each renewal.
   Debian's `certbot.timer` renews it automatically.
7. Installs the full nginx site as `/etc/nginx/sites-available/mtx.colonycollapse.net` and reloads
   nginx.
8. Opens the ports in `ufw` if ufw is installed.

| File here | Installed as | What it is |
|---|---|---|
| `setup.sh` | (run it) | the installer |
| `mediamtx.yml` | `/etc/mediamtx/mediamtx.yml` | MediaMTX config: one stream, `revuzz`, anyone may watch, only `obs` may publish |
| `mediamtx.service` | `/etc/systemd/system/mediamtx.service` | keeps MediaMTX running, as the `mediamtx` user, sandboxed |
| `nginx/mtx.colonycollapse.net.conf` | `/etc/nginx/sites-available/` | HTTPS, the viewer page, and passing requests on to MediaMTX |
| `www/index.html` | `/var/www/revuzz/index.html` | the viewer page |

</details>

## Step 2. Install OBS Studio on the Windows PC

OBS Studio is free, open-source software that captures windows and audio and sends them as a live
stream. You need version 30 or newer.

Either download the Windows installer from https://obsproject.com and run it, or in PowerShell:

```powershell
winget install OBSProject.OBSStudio
```

The first time OBS opens, it offers an **Auto-Configuration Wizard**. Click **Cancel**: the settings
below replace it.

The OBS window has a preview in the middle and, along the bottom, panels called **Scenes**,
**Sources**, **Audio Mixer** and **Controls**. A *scene* is a layout; a *source* is one thing in it
(a window, a sound). OBS starts with one scene, which is all you need.

## Step 3. Add the visuals and the sound

First start ReVuzzJS as usual (`npm start`), open http://localhost:8080/ in your browser, and start
ReBuzz playing so you can see what you're capturing.

**The visuals (Window Capture):**

1. In the browser, press `H` to hide the routing panel and `F11` to make the browser fullscreen
   (`F` makes just the page fullscreen, which also works). Then Alt+Tab back to OBS. The browser can
   stay fullscreen behind OBS; it just must not be minimised.
2. In OBS, in the **Sources** panel, click **+** and choose **Window Capture**. Name it `Visuals`
   and click OK.
3. In the window that opens:
   - **Window**: pick the browser window, `[chrome.exe]: ReVuzzJS` (or `[firefox.exe]` / `[msedge.exe]`).
   - **Capture Method**: **Windows 10 (1903 and up)**.
   - Untick **Capture Cursor**.
   - Click OK.
4. If the picture doesn't fill the preview, right-click `Visuals` in Sources and choose
   **Transform > Fit to screen**.

**The sound (Application Audio Capture):**

1. In **Sources**, click **+** and choose **Application Audio Capture (BETA)**. Name it `ReBuzz`.
2. **Window**: pick `[ReBuzz.exe]: ...`. Click OK.
3. In the **Audio Mixer**, you'll now see `ReBuzz` moving with the music. Click the speaker icon on
   **Mic/Aux** and on **Desktop Audio** to mute them, so viewers hear only ReBuzz (Desktop Audio
   would add every other sound on the PC, and doubles ReBuzz).

If `ReBuzz` stays silent in the mixer (some ASIO drivers bypass Windows audio), remove it, unmute
**Desktop Audio** instead, and set ReBuzz's output to a normal Windows device.

## Step 4. Connect OBS to the server

1. **File > Settings > Stream**.
2. **Service**: **WHIP**.
3. **Server**: `https://mtx.colonycollapse.net/revuzz/whip`
4. **Bearer Token**: the whole value from step 1, `obs:` followed by the password, for example
   `obs:Xy7...`.
5. Click **Apply**.

## Step 5. Picture and quality settings

Still in Settings:

**Video** (left-hand list):

- **Base (Canvas) Resolution**: `1920x1080`
- **Output (Scaled) Resolution**: `1920x1080`, or `1280x720` if your upload is slow
- **Common FPS Values**: `60`

**Output**: change **Output Mode** at the top to **Advanced**, then on the **Streaming** tab:

- **Video Encoder**: **NVIDIA NVENC H.264** if you have an NVIDIA card, **AMD HW H.264** for AMD,
  **QuickSync H.264** for Intel graphics, otherwise **x264**. Pick an **H.264** one, not HEVC or AV1:
  not every browser can play those over WebRTC.
- **Rate Control**: **CBR**
- **Bitrate**: **6000 Kbps** for 1080p, **3500 Kbps** for 720p. The fast-moving wireframes are hard
  to compress, so going lower makes them blocky.
- **Keyframe Interval**: **1 s**. A viewer who joins waits for the next keyframe, so this keeps
  joining quick.
- **Profile**: **baseline** (plays everywhere, including Firefox and Safari).
- NVENC: set **Max B-frames** to **0**. x264: set **Tune** to **zerolatency**. WebRTC can't carry
  B-frames.

On the **Audio** tab, set **Audio Bitrate** for track 1 to **160**. (OBS sends Opus audio over WHIP
automatically.)

Click **OK**.

Each viewer receives their own copy of the stream from the server, so the server's upload needs
roughly bitrate × viewers (6 Mbit/s × 10 viewers = 60 Mbit/s). Your home connection only uploads
one copy.

## Step 6. Go live

1. Start ReVuzzJS (`npm start`), the browser (fullscreen, panel hidden) and ReBuzz.
2. In OBS, click **Start Streaming** (Controls panel, bottom right). The status bar at the bottom
   shows a green square and the bitrate once it's connected.
3. Open https://mtx.colonycollapse.net/ on another device (your phone, say) and check you can see and
   hear it. Click the video once to unmute: browsers start videos silent until you click.
4. Send people the link.

Click **Stop Streaming** to finish. Viewers' players wait and pick the stream up again when you next
go live, so the link stays the same.

To control the visuals while streaming, click into the browser window (it is still the window OBS
captures), use the keys as normal (`N`, `P`, `1`–`9`...), then go back to OBS. Keep the panel hidden
(`H`) or viewers see it too.

<details>
<summary>Alternative: a Browser source instead of Window Capture</summary>

OBS can load the page itself, so the browser doesn't need to stay open: **Sources > + > Browser**,
URL `http://localhost:8080/#tunnel` (or `#shader`, `#terrain`), Width 1920, Height 1080, and leave
**Shutdown source when not visible** unticked. Right-click it and choose **Interact** to use the
page's keys (press `H` first to hide the panel). OBS's browser keeps its own storage, so your presets
aren't there: use **export all** in your normal browser and **import…** in the Interact window.

</details>

If you notice the beat flashes and the sound drifting apart, use **Edit > Advanced Audio
Properties** and give `ReBuzz` a **Sync Offset** (positive delays the sound).

## Watching

Viewers go to https://mtx.colonycollapse.net/. It uses WebRTC, so they are under a second behind
you. If the player stays black, **Not playing? Try HLS** at the bottom switches to HLS, which is a
few seconds behind but works on networks that block WebRTC.

Direct links: `https://mtx.colonycollapse.net/revuzz/` (the WebRTC player on its own),
`https://mtx.colonycollapse.net/hls/revuzz/` (the HLS player), and
`https://mtx.colonycollapse.net/hls/revuzz/index.m3u8` to open in VLC or mpv.

## Looking after the server

### See what's happening

OBS connecting, viewers joining and leaving:

```bash
journalctl -u mediamtx -f        # Ctrl+C to stop watching
```

When OBS connects you'll see `is publishing to path 'revuzz'`.

### Changing the publish password

```bash
NEW=$(openssl rand -base64 18 | tr -d '/+=') && echo "Bearer Token: obs:$NEW"
HASH=$(printf '%s' "$NEW" | openssl dgst -binary -sha256 | openssl base64)
sudo sed -i "s|pass: sha256:.*|pass: sha256:$HASH|" /etc/mediamtx/mediamtx.yml
sudo systemctl restart mediamtx
```

Put the printed Bearer Token into OBS (step 4).

### Updating

After pulling changes to this folder (`git pull`), run `sudo ./setup.sh` again. It
keeps your `/etc/mediamtx/mediamtx.yml` and password. To move to a newer MediaMTX:
`sudo MEDIAMTX_VERSION=v1.x.y ./setup.sh`.

### Copied the folder from Windows instead of cloning?

If `setup.sh` fails with `bash\r: No such file or directory`, the files have Windows line
endings. Fix them with
`sed -i 's/\r$//' setup.sh mediamtx.yml mediamtx.service nginx/*.conf www/index.html` and run it
again. (The repo's `.gitattributes` now prevents this for new checkouts.)

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| OBS: "Failed to connect", server log says `authentication failed` | Bearer Token wrong. It is `obs:` followed by the password. |
| OBS: no WHIP in the Service list | OBS older than 30. |
| OBS fails to connect, but the server log shows the session created (no auth error) | UDP 8189 blocked inbound on the server. OBS sends its media there too. |
| Page loads, player spins forever, HLS works | UDP and TCP 8189 blocked (server or provider firewall), or NAT without the forward. |
| Video plays, no sound | The viewer hasn't clicked the video yet, or in OBS the `ReBuzz` source picked the wrong window, or it is muted in the Audio Mixer. |
| OBS preview is black | The browser window is minimised, or Window Capture picked the wrong window or capture method (step 3). |
| Blocky picture in busy scenes | Raise the bitrate, or drop to 720p60 at the same bitrate. |
| certbot fails | DNS not pointing at the server yet, or port 80 closed. |
