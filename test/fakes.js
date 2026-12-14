// Stand-ins for what Cloudflare gives the hosted Worker, so worker/hosted.js runs under Node.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { toNode } from '../src/server.js';
import { createWorker, FREE, RoomObject, StartsObject } from '../worker/hosted.js';

export const LOOKUPS_PER_MINUTE = 60; // as wrangler.jsonc sets it
export const KEYED_PER_MINUTE = 600; // likewise

// A Durable Object's storage. Values are copied in and out, as Cloudflare stores them.
export class Storage {
  map = new Map();
  alarm = null;
  writes = 0;
  async get(key) {
    return structuredClone(this.map.get(key));
  }
  async put(key, value) {
    this.writes++;
    this.map.set(key, structuredClone(value));
  }
  async list({ prefix }) {
    return new Map([...this.map].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v)]));
  }
  async delete(key) {
    return this.map.delete(key);
  }
  async deleteAll() {
    this.map.clear();
  }
  async setAlarm(at) {
    this.writes++;
    this.alarm = at;
  }
  async getAlarm() {
    return this.alarm;
  }
  async deleteAlarm() {
    this.alarm = null;
  }
}

// One live object per name. evict drops it, and the next call builds a new one over the same
// storage, as Cloudflare does with an object left idle.
export class Namespace {
  live = new Map();
  stores = new Map();
  constructor(make) {
    this.make = make;
  }
  getByName(name) {
    if (!this.stores.has(name)) this.stores.set(name, new Storage());
    if (!this.live.has(name)) this.live.set(name, this.make(this.stores.get(name)));
    return this.live.get(name);
  }
  evict(name) {
    this.live.delete(name);
  }
}

// A rate limiter that only counts, never forgets.
const limiter = (max) => {
  const counts = new Map();
  return { limit: async ({ key }) => ({ success: counts.set(key, (counts.get(key) ?? 0) + 1).get(key) <= max }) };
};

// The env a deployed Worker gets: both namespaces, the two limiters, the files in public/ as its assets,
// and DAILY_ROOMS.
export function hostedEnv(vars = {}, limits = FREE.limits) {
  const env = {
    DAILY_ROOMS: '30',
    ...vars,
    STARTS: new Namespace((storage) => new StartsObject(storage)),
    LOOKUPS: limiter(LOOKUPS_PER_MINUTE),
    KEYED: limiter(KEYED_PER_MINUTE),
    ASSETS: { fetch: async (url) => new Response(await readFile(new URL(`../public${new URL(url).pathname}`, import.meta.url))) },
  };
  env.ROOM = new Namespace((storage) => new RoomObject(storage, env, limits));
  return env;
}

// A stand-in speech model. A clip, made by `clip`, is base64 of what the model should answer: the text it hears and the
// seconds it reports, or `fail` for a model that refuses. `hear` is the room server's shape, and `ai` Workers AI's
// binding, which keeps what it was asked. Setting `hold` to a promise keeps each call waiting until it settles.
export const clip = (said) => Buffer.from(JSON.stringify(said)).toString('base64');
export function fakeModel() {
  const model = { calls: 0, running: 0, most: 0, hold: null, asked: [] };
  model.hear = async (audio) => {
    model.calls++;
    model.most = Math.max(model.most, ++model.running);
    try {
      await model.hold;
      const said = JSON.parse(Buffer.from(audio, 'base64').toString());
      if (said.fail) throw new Error('3040: Capacity temporarily exceeded');
      return said;
    } finally {
      model.running--;
    }
  };
  model.ai = {
    run: async (name, input) => {
      model.asked.push([name, input]);
      const { text, seconds } = await model.hear(input.audio);
      return { text, ...(seconds !== undefined && { transcription_info: { duration: seconds } }) };
    },
  };
  return model;
}

// The Worker behind a Node server, with the caller's address where Cloudflare puts it, and in place
// of the Node server's rooms a stand-in that finds each room in its own object.
export function hostedServer(vars, policy = {}) {
  const env = hostedEnv(vars);
  const worker = createWorker(policy);
  const http = createServer((req, res) => {
    req.headers['cf-connecting-ip'] = req.socket.remoteAddress; // Cloudflare writes over whatever the caller sent
    toNode(req, res, new URL(req.url, 'http://x'), (request) => worker.fetch(request, env));
  });
  const of = (code) => env.ROOM.getByName(code);
  const rooms = {
    get: (code) => of(code).rooms.get(code),
    state: (room) => of(room.code).rooms.state(room),
    subscribe: (room, fn) => of(room.code).rooms.subscribe(room, fn),
    get rooms() {
      return new Map([...env.ROOM.live.values()].flatMap((o) => [...o.rooms.rooms]));
    },
    // What the Node server's sweep does: every object whose alarm is due runs it.
    sweep: () => Promise.all([...env.ROOM.live].filter(([name]) => (env.ROOM.stores.get(name).alarm ?? Infinity) <= Date.now()).map(([, o]) => o.alarm())),
  };
  return { http, rooms, env };
}
