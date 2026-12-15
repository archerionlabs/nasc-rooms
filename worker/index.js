// The Cloudflare entry, and the only file that imports Cloudflare's runtime. It cannot run under Node,
// so the tests run worker/hosted.js instead, and this file is checked by a `wrangler dev` pass.
import { DurableObject } from 'cloudflare:workers';
import { createWorker, FREE, RoomObject, StartsObject } from './hosted.js';

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = new RoomObject(ctx.storage, env, FREE.limits, (promise) => ctx.waitUntil(promise));
  }
  fetch(request) {
    return this.room.fetch(request);
  }
  alarm() {
    return this.room.alarm();
  }
  create(owner, limit, wake, code, share, day, voice, transcribe) {
    return this.room.create(owner, limit, wake, code, share, day, voice, transcribe);
  }
}

export class Starts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.starts = new StartsObject(ctx.storage);
  }
  take(ip, perDay, counts, who) {
    return this.starts.take(ip, perDay, counts, who);
  }
  giveBack(day) {
    return this.starts.giveBack(day);
  }
  tally(names, who) {
    return this.starts.tally(names, who);
  }
  stats() {
    return this.starts.stats();
  }
  alarm() {
    return this.starts.alarm();
  }
}

export default createWorker(FREE);
