/**
 * Measures the README's Numbers table: one 100 MiB response read with
 * multipart-stream, against loading it whole and then splitting it.
 *
 * Run:
 *   pnpm bench
 */
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import type { Reading } from './client.js';

const RUNS = 3;
const TOTAL_BYTES = 100 * 1024 ** 2;
const MODES = ['stream', 'buffer'] as const;
type Mode = (typeof MODES)[number];

const script = (name: string): string => fileURLToPath(new URL(name, import.meta.url));

async function measure(mode: Mode, url: string): Promise<Reading> {
  // A fresh process each time: memory the last run freed would hide what this one needs.
  const child = fork(script('client.ts'), [mode, url], {
    execArgv: [...process.execArgv, '--expose-gc'],
  });
  const exited = once(child, 'exit').then(([code]) => {
    throw new Error(`The ${mode} reader exited with ${String(code)} before it reported.`);
  });
  const [reading] = (await Promise.race([once(child, 'message'), exited])) as [Reading];
  exited.catch(() => undefined);
  if (reading.bytes !== TOTAL_BYTES) throw new Error(`${mode} read ${reading.bytes} bytes.`);
  return reading;
}

async function measureAll(base: string, gapMs: number): Promise<Record<Mode, Reading[]>> {
  const readings: Record<Mode, Reading[]> = { stream: [], buffer: [] };
  for (let run = 0; run < RUNS; run++) {
    for (const mode of MODES) readings[mode].push(await measure(mode, `${base}/?gap=${gapMs}`));
  }
  return readings;
}

function range(readings: Reading[], key: keyof Reading): string {
  const values = readings.map((r) => Math.round(r[key]));
  return `${Math.min(...values)} to ${Math.max(...values)}`;
}

const server = fork(script('server.ts'));
try {
  const [port] = (await once(server, 'message')) as [number];
  const base = `http://127.0.0.1:${port}`;
  const steady = await measureAll(base, 0);
  const paused = await measureAll(base, 200);
  for (const mode of MODES) {
    const peak = range([...steady[mode], ...paused[mode]], 'peakMiB');
    const first = range(paused[mode], 'firstPartMs');
    const total = range(steady[mode], 'totalMs');
    process.stdout.write(
      `${mode}: peak memory ${peak} MiB; first part with 200 ms pauses ${first} ms; ` +
        `whole response without pauses ${total} ms\n`,
    );
  }
  process.stdout.write(`Node ${process.version} on ${process.platform}\n`);
} finally {
  server.disconnect();
}
