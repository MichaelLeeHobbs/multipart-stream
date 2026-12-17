/** Reads one response and sends `run.ts` what it cost: `client.ts <stream|buffer> <url>`. */
import { fetchAndHandleMultipart } from '../src/index.js';

export interface Reading {
  bytes: number;
  firstPartMs: number;
  totalMs: number;
  peakMiB: number;
}

const [mode, url] = process.argv.slice(2);
if (url === undefined || globalThis.gc === undefined) {
  throw new Error('Run this through `pnpm bench`.');
}

globalThis.gc();
const baseline = process.memoryUsage.rss();
let peak = baseline;
const sample = (): void => {
  peak = Math.max(peak, process.memoryUsage.rss());
};
const start = performance.now();
let firstPartMs: number | undefined;
let bytes = 0;

async function readStreaming(from: string): Promise<void> {
  await fetchAndHandleMultipart(from, {
    idleTimeoutMs: 30_000,
    totalTimeoutMs: 60_000,
    parser: async (part) => {
      firstPartMs ??= performance.now() - start;
      for await (const chunk of part.body) {
        bytes += (chunk as Buffer).length;
        sample();
      }
    },
  });
}

async function readWhole(from: string): Promise<void> {
  const body = Buffer.from(await (await fetch(from)).arrayBuffer());
  sample();
  let at = body.indexOf('--BENCH');
  for (;;) {
    const next = body.indexOf('--BENCH', at + 1);
    if (next === -1) return;
    firstPartMs ??= performance.now() - start;
    bytes += body.subarray(body.indexOf('\r\n\r\n', at) + 4, next - 2).length;
    at = next;
  }
}

const timer = setInterval(sample, 5);
await (mode === 'stream' ? readStreaming(url) : readWhole(url));
clearInterval(timer);
sample();

const reading: Reading = {
  bytes,
  firstPartMs: firstPartMs ?? NaN,
  totalMs: performance.now() - start,
  peakMiB: (peak - baseline) / 1024 ** 2,
};
process.send?.(reading, () => process.disconnect());
