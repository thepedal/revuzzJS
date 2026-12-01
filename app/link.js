// The link to a server for viewers over the internet (deploy/watch): a WireGuard tunnel called
// "revuzz" between this computer and the server, and one Windows Firewall rule that lets the
// server, and nothing else, reach the page port over it. The app sets both up from the block of
// config the server's wireguard.sh prints, through WireGuard for Windows, with one administrator
// prompt, and shows whether the link is up.
//
// No Electron in here, so `npm test` can cover it. Nothing here runs anything by itself: it
// checks the pasted block, writes the two PowerShell scripts, and reads what Windows answers.

export const LINK_NAME = 'revuzz';
export const SERVICE_NAME = 'WireGuardTunnel$' + LINK_NAME;
export const RULE_NAME = 'ReVuzzJS viewers (WireGuard)';
export const DATA_DIR = 'ReVuzzJS-link';            // under %ProgramFiles%
export const RESULT_FILE = 'link-result.txt';
export const WIREGUARD_URL = 'https://www.wireguard.com/install/';

const KEY = /^[A-Za-z0-9+/]{43}=$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const ipv4 = (s) => { const m = IPV4.exec(s); return !!m && m.slice(1).every((n) => Number(n) <= 255); };
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

// Read the block wireguard.sh printed. Only the lines a link needs are taken from it, and the
// config that is installed is written afresh from those, so nothing else a pasted text might
// carry (a script to run, a route for all traffic) can get in.
// Returns { ok: true, conf, pcAddress, serverAddress, endpoint } or { ok: false, error }.
export function parseLinkConfig(text) {
  const got = { interface: {}, peer: {} };
  let section = null, peers = 0;
  for (const raw of String(text ?? '').slice(0, 20000).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line || /^-+$/.test(line)) continue;
    const head = /^\[(\w+)\]$/.exec(line);
    if (head) {
      section = head[1].toLowerCase();
      if (section === 'peer') peers++;
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 1 || !got[section]) continue;
    got[section][line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim();
  }
  const fail = (error) => ({ ok: false, error });
  const { privatekey, address } = got.interface, { publickey, endpoint, allowedips } = got.peer;
  if (!privatekey && !publickey) return fail('That is not the block wireguard.sh printed: copy everything between its two dashed lines.');
  if (peers > 1) return fail('The block has more than one [Peer]. A link has one: the server.');
  if (!KEY.test(privatekey ?? '')) {
    return fail(/^\(/.test(privatekey ?? '')
      ? 'This block has no private key: it was made for a key pair of the PC\'s own. Run "sudo ./wireguard.sh" on the server with no key after it, and paste what that prints.'
      : 'The PrivateKey line is missing or cut short.');
  }
  if (!KEY.test(publickey ?? '')) return fail('The [Peer] PublicKey line is missing or cut short.');
  const pc = /^([\d.]+)\/32$/.exec(address ?? ''), server = /^([\d.]+)\/32$/.exec(allowedips ?? '');
  if (!pc || !ipv4(pc[1])) return fail('The Address line should be one address ending in /32, like 10.77.0.2/32.');
  if (!server || !ipv4(server[1])) return fail('The AllowedIPs line should be the server\'s one address on the link, like 10.77.0.1/32.');
  const end = /^(.+):(\d{1,5})$/.exec(endpoint ?? '');
  if (!end || !(ipv4(end[1]) || HOST.test(end[1])) || Number(end[2]) < 1 || Number(end[2]) > 65535) {
    return fail('The Endpoint line should be the server\'s address and port, like 203.0.113.5:51820.');
  }
  const conf = [
    '[Interface]', `PrivateKey = ${privatekey}`, `Address = ${pc[1]}/32`, '',
    '[Peer]', `PublicKey = ${publickey}`, `Endpoint = ${end[1]}:${end[2]}`, `AllowedIPs = ${server[1]}/32`,
    'PersistentKeepalive = 25', '',
  ].join('\r\n');
  return { ok: true, conf, pcAddress: pc[1], serverAddress: server[1], endpoint: `${end[1]}:${end[2]}` };
}

// ---- the two scripts, run as administrator ----------------------------------------------------
// They say how it went in %ProgramFiles%\ReVuzzJS-link\link-result.txt, as "<token> ok" or
// "<token> error: ...", since nothing an elevated program prints comes back to the app. The token
// is a word the app makes up for each run, so an answer left by an earlier run is not mistaken
// for this one's. The config, with its private key, is
// kept in a folder beside that which only administrators and Windows itself can open; WireGuard's
// service reads it from there each time the computer starts. Both are under Program Files, where
// only an administrator can put things, so nothing can be laid in the scripts' way beforehand.

const TOKEN = /^[a-f0-9]{8,64}$/;
const head = (token) => `$ErrorActionPreference = 'Stop'
$token = '${token}'
$dir = Join-Path $env:ProgramFiles '${DATA_DIR}'
$out = Join-Path $dir '${RESULT_FILE}'
$link = Join-Path $dir 'link'
$wg = Join-Path $env:ProgramFiles 'WireGuard\\wireguard.exe'
$service = '${SERVICE_NAME}'
function Remove-Tunnel {
  if (-not (Get-Service -Name $service -ErrorAction SilentlyContinue)) { return }
  if (Test-Path $wg) { Start-Process -FilePath $wg -ArgumentList '/uninstalltunnelservice', '${LINK_NAME}' -Wait }
  for ($i = 0; $i -lt 40 -and (Get-Service -Name $service -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 250 }
  if (Get-Service -Name $service -ErrorAction SilentlyContinue) { throw 'The old tunnel would not stop. Deactivate "${LINK_NAME}" in the WireGuard window and try again.' }
}
try {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
`;
const TAIL = `  Set-Content -Path $out -Value ($token + ' ok') -Encoding ASCII
} catch {
  try { Set-Content -Path $out -Value ($token + ' error: ' + $_.Exception.Message) -Encoding ASCII } catch {}
  exit 1
}
`;

// conf: parseLinkConfig's; serverAddress: the server's address on the link; httpPort: the page port.
export function setupScript({ conf, serverAddress, httpPort, token }) {
  if (!TOKEN.test(token ?? '')) throw new Error('bad token');
  if (!ipv4(serverAddress)) throw new Error('bad server address');
  if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535) throw new Error('bad port');
  const b64 = Buffer.from(conf, 'utf8').toString('base64');
  return head(token) + `  if (-not (Test-Path $wg)) { throw 'WireGuard for Windows is not installed.' }
  New-Item -ItemType Directory -Force -Path $link | Out-Null
  & icacls.exe $link /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not close the config folder to other users.' }
  Remove-Tunnel
  $conf = Join-Path $link '${LINK_NAME}.conf'
  [IO.File]::WriteAllBytes($conf, [Convert]::FromBase64String('${b64}'))
  $p = Start-Process -FilePath $wg -ArgumentList '/installtunnelservice', ('"' + $conf + '"') -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw ('WireGuard could not install the tunnel (code ' + $p.ExitCode + ').') }
  for ($i = 0; $i -lt 60; $i++) {
    $s = Get-Service -Name $service -ErrorAction SilentlyContinue
    if ($s -and $s.Status -eq 'Running') { break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $s -or $s.Status -ne 'Running') { throw 'WireGuard installed the tunnel but it did not start.' }
  Get-NetFirewallRule -DisplayName '${RULE_NAME}' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName '${RULE_NAME}' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${httpPort} -RemoteAddress ${serverAddress} | Out-Null
` + TAIL;
}

export function removeScript({ token }) {
  if (!TOKEN.test(token ?? '')) throw new Error('bad token');
  return head(token) + `  Remove-Tunnel
  Get-NetFirewallRule -DisplayName '${RULE_NAME}' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  if (Test-Path $link) { Remove-Item -Recurse -Force -Path $link }
` + TAIL;
}

// How to run one of those as administrator: the arguments for a plain powershell.exe, which asks
// Windows to start an elevated one (that is the administrator prompt) and waits for it. The
// script travels inside the command line, encoded, so there is no file for anything else to
// change between the prompt and the run.
export function elevatedArgs(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  if (encoded.length > 30000) throw new Error('script too long for a command line');
  return ['-NoProfile', '-NonInteractive', '-Command',
    `$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}'; exit $p.ExitCode`];
}

// What link-result.txt says about the run with this token: { ok: true } or { ok: false, error }.
export function readResult(text, token) {
  const t = String(text ?? '').replace(/^\uFEFF/, '').trim();
  if (t === `${token} ok`) return { ok: true };
  if (t.startsWith(`${token} error: `)) return { ok: false, error: t.slice(token.length + 8, token.length + 408) };
  return { ok: false, error: 'It did not say how it went.' };
}

// What `sc.exe query WireGuardTunnel$revuzz` answered: 'running', 'stopped' (installed, not
// running), 'none' (no such tunnel) or 'unknown'.
export function serviceState(code, stdout) {
  const out = String(stdout ?? '');
  if (code === 1060 || /\b1060\b/.test(out)) return 'none';
  const m = /STATE\s*:\s*(\d+)/.exec(out);
  if (!m) return 'unknown';
  return m[1] === '4' ? 'running' : m[1] === '1' ? 'stopped' : 'unknown';   // 2 and 3: starting, stopping
}

// This computer's address on the link, from os.networkInterfaces(): the tunnel shows up as a
// network adapter with the tunnel's name. '' while the link is off.
export function linkAddress(interfaces) {
  for (const [name, list] of Object.entries(interfaces ?? {})) {
    if (name.toLowerCase() !== LINK_NAME) continue;
    for (const a of list ?? []) if (a.family === 'IPv4' || a.family === 4) return a.address;
  }
  return '';
}
