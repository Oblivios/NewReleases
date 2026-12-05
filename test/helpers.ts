import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Point the app at a throwaway database and .env before anything imports
 * src/config.ts. Call it at the top of a test file, then import app modules
 * with a dynamic import().
 */
export function useTempEnv(extra: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newreleases-test-'));
  process.env.DB_PATH = path.join(dir, 'test.db');
  process.env.ENV_FILE = path.join(dir, '.env');
  // Empty values keep a developer's real .env (loaded by dotenv) out of tests.
  for (const k of ['NOTIFY_EMAIL', 'DISCORD_WEBHOOK_URL', 'SMTP_HOST', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'HOST', 'BASE_URL']) {
    if (!(k in extra)) process.env[k] = '';
  }
  Object.assign(process.env, extra);
  return dir;
}

export interface TestServer {
  url: string;
  requests: { method: string; url: string; body: string }[];
  close(): Promise<void>;
}

/** A tiny HTTP server whose responses come from `handler`. Records every request. */
export async function startServer(
  handler: (req: http.IncomingMessage, body: string) => { status?: number; type?: string; body?: string },
): Promise<TestServer> {
  const requests: TestServer['requests'] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests.push({ method: req.method ?? '', url: req.url ?? '', body });
      const out = handler(req, body);
      res.writeHead(out.status ?? 200, { 'Content-Type': out.type ?? 'text/plain' });
      res.end(out.body ?? '');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
