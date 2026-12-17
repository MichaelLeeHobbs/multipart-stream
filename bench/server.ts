/** Serves one 100 MiB `multipart/related` response per request; `run.ts` forks it. */
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const PARTS = 10;
const CHUNKS_PER_PART = 160;
const CHUNK = Buffer.alloc(64 * 1024, 'a');

async function send(res: http.ServerResponse, gapMs: number): Promise<void> {
  const write = async (data: string | Buffer): Promise<void> => {
    if (!res.write(data)) await once(res, 'drain');
  };
  res.writeHead(200, { 'content-type': 'multipart/related; boundary=BENCH' });
  for (let part = 0; part < PARTS; part++) {
    await write(
      `--BENCH\r\nContent-Type: application/octet-stream\r\nContent-ID: <${part}>\r\n\r\n`,
    );
    for (let i = 0; i < CHUNKS_PER_PART; i++) await write(CHUNK);
    await write('\r\n');
    if (gapMs > 0) await sleep(gapMs);
  }
  res.end('--BENCH--\r\n');
}

const server = http.createServer((req, res) => {
  void send(res, Number(new URL(req.url ?? '/', 'http://localhost').searchParams.get('gap')));
});
server.listen(0, '127.0.0.1', () => {
  process.send?.((server.address() as AddressInfo).port);
});
process.on('disconnect', () => process.exit(0));
