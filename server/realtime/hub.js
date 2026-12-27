// The WebSocket hub.
//
// The promise to every fan: you receive every ball, once, in seq order.
// It holds because each connection carries one number, lastSeq, and there is
// one rule: send ball N only to a connection whose lastSeq is N-1. Anyone
// further behind goes through #catchUp, which reads the missing balls from the
// log first. A new connection, a reconnect with ?since=, a slow phone and a
// message lost between instances are all the same case.
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';

const REPLAY_CHUNK = 100;
const PAUSE_ABOVE = 256 * 1024; // stop replaying while this much is unsent
const DROP_ABOVE = 2 * 1024 * 1024; // hopeless connection: close it, it will resume with ?since=
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Recent balls of one match, already serialised once for all fans. */
class BallLog {
  constructor(max) { this.max = max; this.items = []; this.last = 0; }
  get first() { return this.items[0]?.seq ?? this.last + 1; }
  append(ball) {
    this.items.push({ seq: ball.seq, game: ball.game, ball, text: JSON.stringify(ball) });
    this.last = ball.seq;
    if (this.items.length > this.max * 1.2) this.items.splice(0, this.items.length - this.max);
  }
  after(seq, limit = Infinity) { return this.items.slice(Math.max(0, seq + 1 - this.first), Math.max(0, seq + 1 - this.first) + limit); }
  update(seq, patch) {
    const item = this.items[seq - this.first];
    if (!item) return;
    Object.assign(item.ball, patch);
    item.text = JSON.stringify(item.ball);
  }
}

export class Hub {
  constructor({ store, bus, log = console, logSize = 3000 }) {
    Object.assign(this, { store, bus, log, logSize, instance: randomUUID() });
    this.matches = new Map(); // matchId -> { log, clients:Set, early:Map, filling }
    this.presence = new Map(); // `${instance}|${matchId}` -> { count, at }
    this.ballListeners = new Set();
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
    bus.subscribe((event) => this.#onEvent(event));
    this.timers = [
      setInterval(() => this.#heartbeat(), 25_000),
      setInterval(() => this.#watchdog(), 500),
      setInterval(() => this.#announcePresence(), 5_000),
    ];
  }

  async load(matchId) {
    const ballLog = new BallLog(this.logSize);
    const { lastSeq, balls } = await this.store.recentBalls(matchId, this.logSize);
    balls.forEach((b) => ballLog.append(b));
    ballLog.last = lastSeq;
    this.matches.set(matchId, { log: ballLog, clients: new Set(), early: new Map(), filling: false, seenAt: Date.now() });
  }

  latestSeq(matchId) { return this.matches.get(matchId)?.log.last ?? 0; }

  /** Ball JSON strings after `since`, from memory when possible, else the database. */
  async textsAfter(matchId, since) {
    const { log } = this.matches.get(matchId);
    if (since + 1 >= log.first) return log.after(since).map((i) => i.text);
    return (await this.store.ballsAfter(matchId, since)).map((b) => JSON.stringify(b));
  }

  // ---- connections

  handleUpgrade(req, socket, head) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    this.wss.handleUpgrade(req, socket, head, (ws) => this.#connect(ws, url.searchParams));
  }

  #connect(ws, params) {
    const matchId = params.get('matchId') ?? '';
    const match = this.matches.get(matchId);
    ws.on('error', () => {});
    if (!match) return ws.close(4404, 'unknown match');
    const raw = params.get('since');
    if (raw !== null && raw !== '' && !/^\d{1,9}$/.test(raw)) return ws.close(4400, 'since must be a whole number');
    const latest = match.log.last;
    // No since: start from the next ball. A since from the future means the
    // client has another server's history, so it also starts from here.
    const since = raw === null || raw === '' ? latest : Math.min(Number(raw), latest);
    const client = { ws, matchId, lastSeq: since, busy: false, alive: true };
    ws.on('pong', () => { client.alive = true; });
    ws.on('close', () => { match.clients.delete(client); });
    ws.on('message', (data) => { if (data.toString() === '{"type":"ping"}') ws.send('{"type":"pong"}'); });
    ws.send(JSON.stringify({ type: 'hello', matchId, latestSeq: latest, since, viewers: this.viewers(matchId) + 1 }));
    match.clients.add(client);
    this.#catchUp(match, client);
  }

  /** Send every missed ball in order. Ends by going live with no gap: there is
   *  no await between the last `lastSeq < log.last` check and busy = false. */
  async #catchUp(match, client) {
    if (client.busy) return;
    client.busy = true;
    try {
      while (client.ws.readyState === 1 && client.lastSeq < match.log.last) {
        const inMemory = client.lastSeq + 1 >= match.log.first;
        const chunk = inMemory
          ? match.log.after(client.lastSeq, REPLAY_CHUNK)
          : (await this.store.ballsAfter(client.matchId, client.lastSeq, REPLAY_CHUNK)).map((b) => ({ seq: b.seq, text: JSON.stringify(b) }));
        if (!chunk.length) break;
        for (const item of chunk) {
          client.ws.send(item.text);
          client.lastSeq = item.seq;
        }
        const giveUpAt = Date.now() + 30_000;
        while (client.ws.readyState === 1 && client.ws.bufferedAmount > PAUSE_ABOVE) {
          if (Date.now() > giveUpAt) return client.ws.terminate();
          await sleep(25);
        }
      }
    } catch (err) {
      this.log.error('[hub] replay failed:', err.message);
      client.ws.close(1011, 'replay failed');
    } finally {
      client.busy = false;
    }
  }

  // ---- events

  #onEvent(event) {
    if (event.kind === 'presence') {
      this.presence.set(`${event.instance}|${event.matchId}`, { count: event.count, at: Date.now() });
      return;
    }
    const match = this.matches.get(event.matchId);
    if (!match) return;
    if (event.kind === 'ball') this.#onBall(event.matchId, match, event.ball);
    else if (event.kind === 'commentary') {
      match.log.update(event.seq, { commentary: event.text, commentarySource: 'ai' });
      this.#sendAll(match, { type: 'commentary', matchId: event.matchId, seq: event.seq, text: event.text, source: 'ai' });
    } else if (event.kind === 'message') this.#sendAll(match, event.message);
  }

  #onBall(matchId, match, ball) {
    match.seenAt = Date.now();
    if (ball.seq <= match.log.last) return; // already have it
    if (ball.seq > match.log.last + 1) {
      match.early.set(ball.seq, ball); // arrived out of order: fetch what is missing
      this.#fillGap(matchId, match);
      return;
    }
    this.#deliver(match, ball);
    while (match.early.has(match.log.last + 1)) {
      const next = match.early.get(match.log.last + 1);
      match.early.delete(next.seq);
      this.#deliver(match, next);
    }
    for (const seq of match.early.keys()) if (seq <= match.log.last) match.early.delete(seq);
  }

  #deliver(match, ball) {
    match.log.append(ball);
    const { text } = match.log.items.at(-1);
    for (const client of match.clients) {
      if (client.ws.readyState !== 1 || client.busy) continue; // a busy client is replaying and will reach this ball
      if (client.ws.bufferedAmount > DROP_ABOVE) client.ws.terminate();
      else if (client.lastSeq === ball.seq - 1) {
        client.ws.send(text);
        client.lastSeq = ball.seq;
      } else this.#catchUp(match, client);
    }
    for (const fn of this.ballListeners) fn(ball);
  }

  async #fillGap(matchId, match) {
    if (match.filling) return;
    match.filling = true;
    try {
      for (const ball of await this.store.ballsAfter(matchId, match.log.last, 500)) {
        if (ball.seq === match.log.last + 1) this.#deliver(match, ball);
      }
    } catch (err) {
      this.log.error('[hub] gap fill failed:', err.message);
    } finally {
      match.filling = false;
    }
  }

  /** Safety net: balls bowled by another instance can still be found in the
   *  database. Poll quickly while Redis is down, gently when a match is quiet. */
  #watchdog() {
    const now = Date.now();
    for (const [matchId, match] of this.matches) {
      const quietFor = now - match.seenAt;
      const every = quietFor > 60_000 ? 5_000 : !this.bus.healthy ? 500 : quietFor > 3_000 ? 1_000 : Infinity;
      if (now - (match.polledAt ?? 0) < every) continue;
      match.polledAt = now;
      this.#fillGap(matchId, match);
    }
  }

  #sendAll(match, message) {
    const text = JSON.stringify(message);
    for (const { ws } of match.clients) if (ws.readyState === 1 && ws.bufferedAmount < DROP_ABOVE) ws.send(text);
  }

  viewers(matchId) {
    let total = this.matches.get(matchId)?.clients.size ?? 0;
    for (const [key, p] of this.presence) {
      const [instance, id] = key.split('|');
      if (id === matchId && instance !== this.instance && Date.now() - p.at < 15_000) total += p.count;
    }
    return total;
  }

  #announcePresence() {
    for (const [matchId, match] of this.matches) {
      this.bus.publish({ kind: 'presence', instance: this.instance, matchId, count: match.clients.size });
      if (match.clients.size) this.#sendAll(match, { type: 'viewers', matchId, count: this.viewers(matchId) });
    }
  }

  #heartbeat() {
    for (const { clients } of this.matches.values()) {
      for (const client of clients) {
        if (!client.alive) { client.ws.terminate(); continue; }
        client.alive = false;
        client.ws.ping();
      }
    }
  }

  close() {
    this.timers.forEach(clearInterval);
    for (const { clients } of this.matches.values()) for (const c of clients) c.ws.close(1012, 'server restarting');
    this.wss.close();
  }
}
