// HTTP front under Node: the handler in app.js (MCP for the AI tools, a small JSON API for the hooks and
// the room page) served by node:http.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Rooms } from './rooms.js';
import { createHandler, callerOf, fail, json } from './app.js';

const PUBLIC = new URL('../public/', import.meta.url);

// Node's request in, the handler's Response out. A client that goes away aborts the request and
// cancels the answer's stream, and writes wait while the client reads slowly.
export async function toNode(req, res, url, respond) {
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  // Read only when the handler asks, so a body it refuses unread is left to Node.
  const chunks = req[Symbol.asyncIterator]();
  const body =
    req.method === 'GET' || req.method === 'HEAD'
      ? undefined
      : new ReadableStream(
          {
            async pull(c) {
              const { done, value } = await chunks.next();
              done ? c.close() : c.enqueue(value);
            },
            cancel: () => req.destroy(),
          },
          { highWaterMark: 0 },
        );
  const response = await respond(url && new Request(url, { method: req.method, headers: req.headers, body, duplex: 'half', signal: gone.signal }));
  res.writeHead(response.status, Object.fromEntries(response.headers));
  const reader = response.body?.getReader();
  if (!reader) return res.end();
  gone.signal.addEventListener('abort', () => reader.cancel().catch(() => {}));
  try {
    // While it waits for the client, a stream the handler gives up on still ends the answer.
    const waiting = () => Promise.race([once(res, 'drain', { signal: gone.signal }).catch(() => {}), reader.closed]);
    for (let r; !(r = await reader.read()).done; ) if (!res.write(r.value)) await waiting();
    res.end();
  } catch {
    res.destroy(); // a stream the handler dropped, such as a page that stopped reading, or a client gone mid-answer
  }
}

// A policy is for a server run on top of this one (see createHandler in app.js). Here it may also have
//   serve(req, res, { url, ip })   answer a request of its own first, with Node's request; true when it did
export function createApp(env = process.env, policy = {}) {
  const rooms = new Rooms();
  // The one request header that the proxy in front of this server overwrites with the caller's
  // address, for example fly-client-ip. A header the proxy only passes along must never be named
  // here: callers could then pick their own address and walk around every limit.
  const proxyHeader = String(env.TRUST_PROXY ?? '').toLowerCase();
  // An on-off value here would be read as a header nobody sends, and every visitor behind the
  // proxy would then count as one caller. Better not to start.
  if (/^(1|true|yes|on)$/.test(proxyHeader)) throw new Error('TRUST_PROXY takes the name of the header your proxy sets, for example fly-client-ip.');
  // Proxies add to these two, and what the caller sent stays in front: each made-up value would be a new caller.
  if (/^(x-forwarded-for|forwarded)$/.test(proxyHeader))
    throw new Error(`TRUST_PROXY cannot be ${proxyHeader}: a caller can write that header itself. Name one your proxy overwrites with the caller's address, for example fly-client-ip.`);
  const ipOf = (req) => callerOf((proxyHeader && req.headers[proxyHeader]) || req.socket.remoteAddress);
  const handle = createHandler(env, policy, rooms, (file) => readFile(new URL(file, PUBLIC)));

  const http = createServer(async (req, res) => {
    // An address like // does not parse, and a web Request cannot carry a method such as TRACE or an
    // address with a name and password in it.
    let url;
    try {
      url = new URL(req.url, 'http://x');
      new Request(url, { method: req.method });
    } catch {
      return toNode(req, res, null, () => json(400, { error: 'bad_request' }));
    }
    try {
      const ip = ipOf(req);
      if (await policy.serve?.(req, res, { url, ip })) return;
      await toNode(req, res, url, (request) => handle(request, { ip }));
    } catch (e) {
      if (res.headersSent) return res.end();
      await toNode(req, res, null, () => fail(e));
    }
  });

  const every = policy.start ? 5000 : 60_000; // rooms a policy limits get their warning and end on time
  const sweeper = setInterval(() => rooms.sweep(every), every);
  sweeper.unref();
  const notices = setInterval(() => {
    for (const room of rooms.rooms.values()) rooms.flushMembership(room);
  }, 1000).unref();
  http.on('close', () => {
    clearInterval(sweeper);
    clearInterval(notices);
  });
  return { http, rooms };
}
