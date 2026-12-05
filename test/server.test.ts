import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** Start the real server with the given env, wait until it says it listens, run fn, stop it. */
async function withServer(env: Record<string, string>, fn: (log: string, port: number) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newreleases-srv-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: path.join(dir, 'test.db'),
      ENV_FILE: path.join(dir, '.env'),
      APP_CONTACT_EMAIL: '', HOST: '', BASE_URL: '', NOTIFY_EMAIL: '', DISCORD_WEBHOOK_URL: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  try {
    const t0 = Date.now();
    while (!/listening on/i.test(log)) {
      if (Date.now() - t0 > 20000) throw new Error(`server did not start:\n${log}`);
      if (child.exitCode != null) throw new Error(`server exited:\n${log}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    // Warnings go to stderr, which can arrive a moment after the stdout line.
    await new Promise((r) => setTimeout(r, 500));
    await fn(log, port);
  } finally {
    child.kill();
    await new Promise((r) => child.once('exit', r));
  }
}

function lanAddress(): string | null {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return null;
}

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    s.setTimeout(1500);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}

test('items 1 and 9: default start binds loopback only, prints the real port, warns about the contact email', async () => {
  await withServer({}, async (log, port) => {
    assert.match(log, new RegExp(`http://localhost:${port}`), log);
    assert.doesNotMatch(log, /localhost:3000/, log);
    assert.match(log, /APP_CONTACT_EMAIL/, log);
    assert.ok(await canConnect('127.0.0.1', port), 'loopback should answer');
    const lan = lanAddress();
    if (lan) assert.equal(await canConnect(lan, port), false, 'server answered on a LAN address');
    else console.log('no LAN interface found; skipped the LAN check');

    const ok = await fetch(`http://127.0.0.1:${port}/api/status`);
    assert.equal(ok.status, 200);
  });
});

test('item 9: the example address from .env.example still warns', async () => {
  await withServer({ APP_CONTACT_EMAIL: 'you@example.com' }, async (log) => {
    assert.match(log, /APP_CONTACT_EMAIL/, log);
  });
});

test('item 1: a request whose Host header is not local is refused while bound to loopback', async () => {
  await withServer({}, async (_log, port) => {
    const status = await new Promise<number>((resolve, reject) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => {
        s.write(`GET /api/status HTTP/1.1\r\nHost: attacker.example:${port}\r\nConnection: close\r\n\r\n`);
      });
      let buf = '';
      s.on('data', (d) => { buf += d; });
      s.on('end', () => resolve(Number(/HTTP\/1\.1 (\d+)/.exec(buf)?.[1])));
      s.on('error', reject);
    });
    assert.equal(status, 403);
  });
});

test('item 1: HOST=0.0.0.0 opts into the LAN and prints a warning', async () => {
  await withServer({ HOST: '0.0.0.0', APP_CONTACT_EMAIL: 'me@mail.test' }, async (log, port) => {
    assert.match(log, /WARNING/, log);
    assert.match(log, /0\.0\.0\.0/, log);
    assert.doesNotMatch(log, /APP_CONTACT_EMAIL/, log);
    const lan = lanAddress();
    if (lan) assert.ok(await canConnect(lan, port), 'LAN address should answer with HOST=0.0.0.0');
    const viaLan = lan ? await fetch(`http://${lan}:${port}/api/status`) : null;
    if (viaLan) assert.equal(viaLan.status, 200);
  });
});
