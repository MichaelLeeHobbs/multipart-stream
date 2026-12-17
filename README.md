<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="multipart-stream: reads multipart/related responses part by part. Your code gets each part as it arrives, with timeouts, cancelling and size limits built in. In production, it has streamed tens of millions of parts of live DICOM medical imaging data (the maintainer, December 2026). Node and TypeScript library, MIT, Node 20.18 or later. An example from the Quickstart calls fetchAndHandleMultipart with an idle timeout, a total timeout and a parser that writes each part to a file and returns the file's name. Its output shows the first file saved before the server sends the second, and the second before the third." src="docs/assets/banner-light.svg" width="100%">
</picture>
</p>

An API sends you a hundred files in one response. Without a streaming parser, you load all of them into memory just to reach the first. multipart-stream hands you each part as it arrives, so you can save the first while the server is still sending the rest.

`@ubercode/multipart-stream` is for Node and TypeScript developers calling an API that answers with one big `multipart/related` response. On one machine, reading 100 MiB added 34 to 67 MiB of memory at peak, against 328 to 334 MiB when loaded whole ([Numbers](#numbers)).

You pass a URL and a function, and the function gets each part with its headers and a Node stream of its body. DICOMweb, the medical imaging API, is one use: ask it for a study, and all the study's files come back in one response.

[Numbers](#numbers) · [How it works](#how-it-works) · [Install](#install) · [Quickstart](#quickstart) · [API](#api) · [Error handling](#error-handling) · [Compatibility](#compatibility)

## Numbers

In production, it has streamed tens of millions of parts of live DICOM medical imaging data. (Source: the maintainer, December 2026.)

Reading one 100 MiB response, 10 parts of 10 MiB each:

| | multipart-stream | `response.arrayBuffer()`, then split |
| --- | --- | --- |
| Peak memory above baseline | **34 to 67 MiB** | 328 to 334 MiB |
| First part readable, when the server pauses 200 ms after each part | **86 to 98 ms** | 2,327 to 2,348 ms |
| Whole response, with no pauses | 454 to 517 ms | **363 to 464 ms** |

The last row is the cost: when the server sends everything at once, streaming took longer in total.

Measured on one machine on December 16, 2026: version 2.0.0 over localhost, Node 26.12.1 on Windows. Memory is resident memory over 6 runs; each time is over 3 runs. To measure it yourself, clone the repo and run `pnpm install`, then `pnpm bench` ([source](bench/run.ts)).

## How it works

| When | What happens |
| --- | --- |
| A part arrives | Your function gets its headers and a stream of its body. Parts come one at a time, in order. |
| You read slowly | The library stops taking data from the server until you catch up, so parts don't pile up in memory. |
| The server stalls, the call takes too long, or you cancel | The request ends and the call rejects with an error that says which it was. |
| The response is cut short | You get an error, never a short result that looks complete. |
| A response has too many parts or huge headers | It is refused at a limit you can raise. You can also limit the size of a part. |

It reads responses. It isn't a parser for `multipart/form-data` uploads (try `@fastify/multipart` or `@hapi/pez`), and it doesn't retry a failed request.

## Install

```bash
npm install @ubercode/multipart-stream
```

Or `pnpm add @ubercode/multipart-stream`, or `yarn add @ubercode/multipart-stream`. It needs Node 20.18.0 or later.

## Quickstart

This file runs on its own. The call you would write comes first; the function under it is a small server that stands in for your API. Save it as `demo.mjs`:

```js
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { fetchAndHandleMultipart } from '@ubercode/multipart-stream';

const server = await startDemoServer();
const url = `http://localhost:${server.address().port}`;

const result = await fetchAndHandleMultipart(url, {
  idleTimeoutMs: 5_000,
  totalTimeoutMs: 30_000,
  parser: async (part) => {
    const name = `file-${part.index + 1}.txt`;
    await writeFile(name, part.body);
    console.log(`client: saved ${name}`);
    return name;
  },
});
console.log(result.parts);
server.close();

// Stands in for your API: three files in one response, half a second apart.
async function startDemoServer() {
  const demo = createServer(async (req, res) => {
    res.writeHead(200, { 'content-type': 'multipart/related; boundary=demo' });
    res.write('--demo\r\n');
    for (const n of [1, 2, 3]) {
      console.log(`server: sending file ${n}`);
      const end = n === 3 ? '--' : '';
      res.write(`Content-Type: text/plain\r\n\r\nHello from file ${n}\r\n--demo${end}\r\n`);
      await sleep(500);
    }
    res.end();
  });
  await new Promise((resolve) => demo.listen(0, resolve));
  return demo;
}
```

Run `node demo.mjs`. Each file is saved before the server sends the next:

```
server: sending file 1
client: saved file-1.txt
server: sending file 2
client: saved file-2.txt
server: sending file 3
client: saved file-3.txt
[ 'file-1.txt', 'file-2.txt', 'file-3.txt' ]
```

Both timeouts are required. `idleTimeoutMs` is the longest wait between two pieces of data, and it keeps counting while your own code holds up the reading, so set it longer than your slowest part takes to handle.

## API

There is one entry point, with no submodule imports. Every function, option, type and error also has documentation in your editor, from the package's `.d.ts` file.

<details>
<summary>The five functions</summary>

| Function | What it does |
| --- | --- |
| `fetchAndHandleMultipart(url, options)` | Calls `fetch`, then your `parser` for each part. Resolves with `{ parts, bytes, elapsedMs, status, headers }`. |
| `parseMultipartRelated(input, options)` | Gives you the parts in a `for await` loop. `input` is a `fetch` `Response`, or a Node `Readable` plus the `boundary` option. |
| `streamToString(readable, encoding?, { maxBytes }?)` | Reads a small body into a string, as UTF-8 unless you say otherwise. |
| `streamToBuffer(readable, { maxBytes }?)` | Reads a small body into a `Buffer`. |
| `extractBoundary(contentType)` | Gets the boundary out of a `Content-Type` header, as RFC 2046 defines it. Its time grows only with the header's length, so a hostile header can't hang it (ReDoS). |

`fetchAndHandleMultipart` rejects a response that isn't `multipart/related`, but doesn't check the HTTP status: look at `result.status`.

</details>

<details>
<summary>Every option, with its default</summary>

Both functions that read parts take these, except where noted. The size limits are [below](#resource-caps-and-security-defaults).

| Option | Default | What it does |
| --- | --- | --- |
| `idleTimeoutMs` | required | The longest wait between two pieces of data. It starts once the response headers are in. |
| `totalTimeoutMs` | required | The longest the whole call may take, the wait for response headers included. |
| `parser` | required | `fetchAndHandleMultipart` only. An async function called with each part. What it returns goes into `result.parts`; `undefined` skips the part. If it throws, the whole call rejects with that error. |
| `boundary` | none | `parseMultipartRelated` only. Required for a Node `Readable`, ignored for a `Response`. |
| `signal` | none | An `AbortSignal` that cancels the call. |
| `fetchInit` | none | `fetchAndHandleMultipart` only. Anything else `fetch` takes, such as `headers`, but not `signal`: use the option above. |
| `onProgress` | none | Called with `{ bytes, elapsedMs, rateBps }` for each part and once at the end. If it throws, the error is logged and reading goes on. |
| `logger` | `console.warn` | Called with `{ level: 'warn', msg, meta? }`. |

Each timeout is a whole number of milliseconds, from 1 to 2,147,483,647.

</details>

<details>
<summary>What a part and a result hold</summary>

A part:

| Field | What it is |
| --- | --- |
| `index` | Its place in the response, from 0. |
| `body` | A Node `Readable`. |
| `contentType` | Its `Content-Type`, or `''` if it has none. |
| `contentId` | Its `Content-ID` as sent, angle brackets included, or `undefined`. |
| `contentLength` | Its `Content-Length` as a number, or `undefined`. What the sender claimed, not a promise. |
| `headers` | Every header. Names are lowercase, and repeated ones are joined with `, `. The object has a `null` prototype, like Node's `IncomingMessage.headers`. |
| `rawHeaders` | The header bytes exactly as sent, as a `Buffer`. |
| `boundary` | The boundary between the parts. |

The result of `fetchAndHandleMultipart`:

| Field | What it is |
| --- | --- |
| `parts` | What your `parser` returned, in order, without the `undefined`s. |
| `bytes` | Bytes received for the whole body, boundaries and part headers included. |
| `elapsedMs` | Time from the call to the result. |
| `status`, `headers` | The HTTP status and headers. There is no `response`, because its body has been read by then. |

The exported types are `StreamingMultipartPart`, `PartParser<T>`, `MultipartFetchResult<T>`, `MultipartHandlerOptions<T>`, `ParseMultipartOptions`, `ProgressSnapshot` and `Logger`.

</details>

<details>
<summary>A fuller example: JSON and binary parts, request headers, progress, cancelling and errors</summary>

```ts
import { writeFile } from 'node:fs/promises';
import {
  fetchAndHandleMultipart,
  MultipartAbortError,
  MultipartIdleTimeoutError,
  MultipartTotalTimeoutError,
  MultipartTruncatedError,
  streamToString,
} from '@ubercode/multipart-stream';

type Part = { kind: 'json'; value: unknown } | { kind: 'file'; name: string };

const cancel = new AbortController(); // call cancel.abort() to stop early

try {
  const result = await fetchAndHandleMultipart<Part>('https://api.example.com/studies/1', {
    idleTimeoutMs: 30_000,
    totalTimeoutMs: 5 * 60_000,
    signal: cancel.signal,
    fetchInit: { headers: { accept: 'multipart/related; type="application/dicom"' } },
    onProgress: ({ bytes, elapsedMs, rateBps }) => {
      console.log(`${bytes} bytes in ${elapsedMs} ms (${rateBps} bytes/s)`);
    },
    parser: async (part) => {
      if (part.contentType.startsWith('application/json')) {
        const text = await streamToString(part.body, 'utf8', { maxBytes: 1_048_576 });
        return { kind: 'json', value: JSON.parse(text) };
      }
      const name = `part-${part.index}.bin`;
      await writeFile(name, part.body);
      return { kind: 'file', name };
    },
  });
  console.log(`HTTP ${result.status}: ${result.parts.length} parts, ${result.bytes} bytes`);
} catch (err) {
  if (err instanceof MultipartIdleTimeoutError) {
    console.error(`No data for ${err.idleTimeoutMs} ms`);
  } else if (err instanceof MultipartTotalTimeoutError) {
    console.error(`Not finished after ${err.totalTimeoutMs} ms`);
  } else if (err instanceof MultipartAbortError) {
    console.error('Cancelled:', err.reason);
  } else if (err instanceof MultipartTruncatedError) {
    console.error(`Response ended early, after ${err.bytesReceived} bytes`);
  } else {
    throw err;
  }
}
```

</details>

<details>
<summary>Read a request body, or any other Node stream, with parseMultipartRelated</summary>

```ts
import { createServer } from 'node:http';
import { extractBoundary, parseMultipartRelated, streamToBuffer } from '@ubercode/multipart-stream';

createServer(async (req, res) => {
  const parts = parseMultipartRelated(req, {
    boundary: extractBoundary(req.headers['content-type']),
    idleTimeoutMs: 30_000,
    totalTimeoutMs: 5 * 60_000,
    maxPartBytes: 10 * 1_048_576,
  });
  for await (const part of parts) {
    if (part.contentType !== 'application/json') {
      part.body.destroy(); // skip this one
      continue;
    }
    const body = await streamToBuffer(part.body);
    console.log(part.index, part.contentType, body.length);
  }
  res.end('ok');
}).listen(8080);
```

Read or destroy each `part.body` before you take the next part: a large one left unread holds up the stream until the idle timeout ends it. Bodies you didn't finish are destroyed when the loop ends.

Take the parts one at a time, as `for await` does. Calling `next()` again before the last call settles won't crash the process, but which call gets which part isn't promised.

</details>

### Resource caps and security defaults

The number of parts and the size of their headers are limited by default. The size of a part's body is not: set `maxPartBytes` whenever you don't control the server.

<details>
<summary>The four limits, with their defaults</summary>

| Option | Default | What it limits |
| --- | --- | --- |
| `maxPartBytes` | no limit | The body of one part. |
| `maxParts` | 10,000 | The parts in one response. |
| `maxHeadersPerPart` | 100 | The header lines of one part. |
| `maxHeaderBytesPerPart` | 16,384 (16 KiB) | The header bytes of one part. |

You can raise a limit but not turn it off: each takes a positive whole number. Going over one closes the connection, then rejects with the matching error from [Error handling](#error-handling).

</details>

## Error handling

Seven error classes cover what can go wrong while reading:

| Error | When | Fields |
| --- | --- | --- |
| `MultipartIdleTimeoutError` | No data arrived for `idleTimeoutMs`: the server stalled, or your code held up the reading that long. | `idleTimeoutMs` |
| `MultipartTotalTimeoutError` | The call took longer than `totalTimeoutMs`. | `totalTimeoutMs` |
| `MultipartAbortError` | Your `signal` fired. | `reason` |
| `MultipartTruncatedError` | The response ended before its closing boundary. | `bytesReceived` |
| `MultipartPartTooLargeError` | A part went over `maxPartBytes`. | `maxPartBytes`, `partIndex`, `bytesReceived` |
| `MultipartHeadersTooLargeError` | A part went over `maxHeadersPerPart` or `maxHeaderBytesPerPart`. | `limit` (`'count'` or `'bytes'`), `partIndex`, `cap`, `observed` |
| `MultipartTooManyPartsError` | The response has more than `maxParts` parts. | `maxParts`, `observed` |

A dropped connection isn't a `MultipartTruncatedError`: it is `fetch`'s own `TypeError: terminated`. Errors from `fetch` and from your `parser` reach you unchanged.

<details>
<summary>Other errors, unfinished bodies and the abort reason</summary>

Bad options, a response that isn't `multipart/related`, a missing boundary and going over `maxBytes` throw a plain `Error` or `TypeError`.

When a call fails, every body still being received fails with the same error, so code waiting on `streamToString(part.body)` rejects instead of hanging. Bodies that had fully arrived stay readable.

`MultipartAbortError.reason` is exactly what you passed to `abort()`, or the `AbortError` Node supplies when you passed nothing. The library adds nothing from the server to it, so it is as safe to log as what you passed.

</details>

### Cross-format `err.name` fallback

`instanceof` is enough unless one process loads both the ESM and the CommonJS build. There it can return `false`, so check `err.name` instead.

<details>
<summary>Why, and how to tell the errors apart by name</summary>

Each build has its own copy of the error classes, so an error from one isn't an `instanceof` the other's class. This happens when, say, your app uses `import` and one of its dependencies uses `require`. `err.name` is always the class name, even in minified code.

```ts
function classify(err: unknown): string {
  if (!(err instanceof Error)) return 'other';
  switch (err.name) {
    case 'MultipartIdleTimeoutError':     return 'idle';
    case 'MultipartTotalTimeoutError':    return 'total';
    case 'MultipartAbortError':           return 'abort';
    case 'MultipartTruncatedError':       return 'truncated';
    case 'MultipartPartTooLargeError':    return 'part-too-large';
    case 'MultipartHeadersTooLargeError': return 'headers-too-large';
    case 'MultipartTooManyPartsError':    return 'too-many-parts';
    default:                              return 'other';
  }
}
```

`tests/integration/cross-format.test.ts` checks all seven names against the built CommonJS bundle.

</details>

## Compatibility

- **Node:** 20.18.0 or later. CI runs Node 20, 22 and 24 on Linux and Windows.
- **Modules:** ESM and CommonJS, with types for each. [`@arethetypeswrong/cli`](https://github.com/arethetypeswrong/arethetypeswrong.github.io) finds no problems in `node10`, `node16` (from either format) or `bundler` resolution.
- **Dependencies:** one, `streamsearch` 1.1.0, which finds the boundaries. The rest of the parsing is in this package.
- **Tree-shaking:** `sideEffects` is `false`.
- **Browsers:** not supported, because the library uses `node:stream`.

## License

[MIT](LICENSE). Copyright (c) 2026 Michael Hobbs.
