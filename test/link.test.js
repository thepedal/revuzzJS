import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as link from '../app/link.js';

// A WireGuard key pair, as base64 text.
function keys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const b64 = (k, field) => Buffer.from(k.export({ format: 'jwk' })[field], 'base64url').toString('base64');
  return { priv: b64(privateKey, 'd'), pub: b64(publicKey, 'x') };
}
const pc = keys(), server = keys();
const block = (over = {}) => {
  const v = { priv: pc.priv, address: '10.77.0.2/32', pub: server.pub, endpoint: '203.0.113.5:51820', allowed: '10.77.0.1/32', ...over };
  return `--------------------------------------------------------------
[Interface]
PrivateKey = ${v.priv}
Address = ${v.address}

[Peer]
PublicKey = ${v.pub}
Endpoint = ${v.endpoint}
AllowedIPs = ${v.allowed}
PersistentKeepalive = 25
--------------------------------------------------------------`;
};
const TOKEN = 'a1b2c3d4e5f60718';

test('the block wireguard.sh prints is read, dashed lines and all', () => {
  const p = link.parseLinkConfig(block());
  assert.equal(p.ok, true);
  assert.equal(p.pcAddress, '10.77.0.2');
  assert.equal(p.serverAddress, '10.77.0.1');
  assert.equal(p.endpoint, '203.0.113.5:51820');
  assert.equal(p.conf, ['[Interface]', `PrivateKey = ${pc.priv}`, 'Address = 10.77.0.2/32', '',
    '[Peer]', `PublicKey = ${server.pub}`, 'Endpoint = 203.0.113.5:51820', 'AllowedIPs = 10.77.0.1/32', 'PersistentKeepalive = 25', ''].join('\r\n'));
  assert.equal(link.parseLinkConfig(block({ endpoint: 'watch.example.org:51900' })).endpoint, 'watch.example.org:51900');
  assert.equal(link.parseLinkConfig(block().replace(/\n/g, '\r\n')).ok, true);
});

test('only what a link needs gets into the installed config', () => {
  const p = link.parseLinkConfig(block() .replace('[Peer]', 'PostUp = calc.exe\nDNS = 6.6.6.6\n[Peer]') + '\nPresharedKey = x\n');
  assert.equal(p.ok, true);
  assert.doesNotMatch(p.conf, /PostUp|DNS|Preshared|calc/);
});

test('a block that would not make a link is turned down with a reason', () => {
  for (const [text, reason] of [
    ['', /not the block/], ['hello', /not the block/],
    [block({ priv: 'short' }), /PrivateKey/],
    [block({ priv: '(keep the line WireGuard on the PC wrote here)' }), /no private key/],
    [block({ pub: 'nope' }), /PublicKey/],
    [block({ address: '10.77.0.2/24' }), /Address/], [block({ address: '10.77.0.999/32' }), /Address/],
    [block({ allowed: '0.0.0.0/0' }), /AllowedIPs/],                       // never all of the PC's traffic
    [block({ allowed: '10.77.0.1/32, 192.168.0.0/16' }), /AllowedIPs/],
    [block({ endpoint: '203.0.113.5' }), /Endpoint/], [block({ endpoint: "x';calc;':1" }), /Endpoint/],
    [block() + '\n[Peer]\nPublicKey = ' + server.pub, /more than one/],
  ]) {
    const p = link.parseLinkConfig(text);
    assert.equal(p.ok, false, text);
    assert.match(p.error, reason);
  }
});

test('the setup script carries the config, the port and the server, and nothing unchecked', () => {
  const p = link.parseLinkConfig(block());
  const s = link.setupScript({ conf: p.conf, serverAddress: p.serverAddress, httpPort: 8081, token: TOKEN });
  assert.ok(s.includes(Buffer.from(p.conf).toString('base64')));
  assert.ok(!s.includes(pc.priv));                                        // the key only inside the encoded config
  assert.match(s, /-LocalPort 8081 -RemoteAddress 10\.77\.0\.1 /);
  assert.match(s, /\/installtunnelservice/);
  assert.throws(() => link.setupScript({ conf: p.conf, serverAddress: "1.1.1.1'; calc; '", httpPort: 8080, token: TOKEN }));
  assert.throws(() => link.setupScript({ conf: p.conf, serverAddress: '10.77.0.1', httpPort: '8080; calc', token: TOKEN }));
  assert.throws(() => link.setupScript({ conf: p.conf, serverAddress: '10.77.0.1', httpPort: 8080, token: "x'; calc" }));
  assert.throws(() => link.removeScript({ token: '' }));
  const args = link.elevatedArgs(s);
  assert.match(args.at(-1), /-Verb RunAs/);
  const encoded = /-EncodedCommand ([A-Za-z0-9+/=]+)'/.exec(args.at(-1))[1];
  assert.equal(Buffer.from(encoded, 'base64').toString('utf16le'), s);
});

test('what Windows answers is read', () => {
  assert.deepEqual(link.readResult(`${TOKEN} ok\r\n`, TOKEN), { ok: true });
  assert.deepEqual(link.readResult(`${TOKEN} error: WireGuard for Windows is not installed.\r\n`, TOKEN), { ok: false, error: 'WireGuard for Windows is not installed.' });
  assert.equal(link.readResult('0000000000000000 ok', TOKEN).ok, false);    // an earlier run's answer
  assert.equal(link.readResult('', TOKEN).ok, false);

  assert.equal(link.serviceState(0, 'SERVICE_NAME: WireGuardTunnel$revuzz\r\n        STATE              : 4  RUNNING \r\n'), 'running');
  assert.equal(link.serviceState(0, '        STATE              : 1  STOPPED \r\n'), 'stopped');
  assert.equal(link.serviceState(0, '        STATE              : 2  START_PENDING \r\n'), 'unknown');
  assert.equal(link.serviceState(1060, '[SC] EnumQueryServicesStatus:OpenService FAILED 1060:\r\n'), 'none');
  assert.equal(link.serviceState(1, ''), 'unknown');

  assert.equal(link.linkAddress({ 'Ethernet 2': [{ family: 'IPv4', address: '192.168.1.5' }], revuzz: [{ family: 'IPv4', address: '10.77.0.2' }] }), '10.77.0.2');
  assert.equal(link.linkAddress({ 'Ethernet 2': [{ family: 'IPv4', address: '192.168.1.5' }] }), '');
});

// ---- on Windows: PowerShell itself reads the scripts -------------------------------------------
const windows = process.platform === 'win32';
const ps = (command) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' });

test('PowerShell finds no mistake in either script', { skip: !windows }, () => {
  const p = link.parseLinkConfig(block());
  for (const script of [link.setupScript({ conf: p.conf, serverAddress: p.serverAddress, httpPort: 8080, token: TOKEN }), link.removeScript({ token: TOKEN })]) {
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    const r = ps(`$e = $null; [System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${b64}')), [ref]$null, [ref]$e) | Out-Null; $e | ForEach-Object { $_.ToString() }; exit $e.Count`);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
});

// The real thing, start to finish: only where it is asked for (REVUZZ_LINK_CI=1), on a machine
// that is already administrator and has WireGuard for Windows, which is the "link" job of
// .github/workflows/windows-app.yml. It installs and removes a tunnel called revuzz.
test('the scripts set a link up and take it away on a real Windows', { skip: !(windows && process.env.REVUZZ_LINK_CI === '1') }, () => {
  const result = path.join(process.env.ProgramFiles, link.DATA_DIR, link.RESULT_FILE);
  const runScript = (script, token) => {
    const r = spawnSync('powershell.exe', link.elevatedArgs(script), { encoding: 'utf8', timeout: 120000 });
    let text = '';
    try { text = fs.readFileSync(result, 'utf8'); } catch {}
    return { status: r.status, out: r.stdout + r.stderr, text, ...link.readResult(text, token) };
  };
  const token = () => crypto.randomBytes(8).toString('hex');
  const p = link.parseLinkConfig(block());

  let t = token();
  let r = runScript(link.setupScript({ conf: p.conf, serverAddress: p.serverAddress, httpPort: 8080, token: t }), t);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(link.serviceState(0, execFileSync('sc.exe', ['query', link.SERVICE_NAME], { encoding: 'utf8' })), 'running');
  const rule = ps(`$r = Get-NetFirewallRule -DisplayName '${link.RULE_NAME}'; $p = $r | Get-NetFirewallPortFilter; $a = $r | Get-NetFirewallAddressFilter; "$($r.Enabled) $($r.Direction) $($r.Action) $($p.Protocol) $($p.LocalPort) $($a.RemoteAddress)"`);
  assert.equal(rule.stdout.trim(), 'True Inbound Allow TCP 8080 10.77.0.1', rule.stderr);
  const conf = path.join(process.env.ProgramFiles, link.DATA_DIR, 'link', 'revuzz.conf');
  assert.equal(fs.readFileSync(conf, 'utf8'), p.conf);
  const acl = execFileSync('icacls.exe', [path.dirname(conf)], { encoding: 'utf8' });
  assert.doesNotMatch(acl, /BUILTIN\\Users|Authenticated Users|Everyone/, acl);
  // the tunnel is a network adapter with this computer's address on the link
  const addr = ps(`(Get-NetIPAddress -InterfaceAlias revuzz -AddressFamily IPv4).IPAddress`);
  assert.equal(addr.stdout.trim(), '10.77.0.2', addr.stderr);

  // again over the top, on another port: one tunnel, one rule, moved
  t = token();
  r = runScript(link.setupScript({ conf: p.conf, serverAddress: p.serverAddress, httpPort: 8081, token: t }), t);
  assert.equal(r.ok, true, JSON.stringify(r));
  const rules = ps(`(Get-NetFirewallRule -DisplayName '${link.RULE_NAME}' | Get-NetFirewallPortFilter | ForEach-Object { $_.LocalPort }) -join ','`);
  assert.equal(rules.stdout.trim(), '8081');

  t = token();
  r = runScript(link.removeScript({ token: t }), t);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(link.serviceState(spawnSync('sc.exe', ['query', link.SERVICE_NAME]).status, ''), 'none');
  assert.equal(ps(`@(Get-NetFirewallRule -DisplayName '${link.RULE_NAME}' -ErrorAction SilentlyContinue).Count`).stdout.trim(), '0');
  assert.equal(fs.existsSync(conf), false);

  // and removing what is not there is fine
  t = token();
  assert.equal(runScript(link.removeScript({ token: t }), t).ok, true);
});
