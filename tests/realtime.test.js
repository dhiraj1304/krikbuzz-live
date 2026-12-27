import test, { before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, range, until } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('websocket', () => {
  let app;
  before(async () => { app = await startApp({ keepGames: 3 }); await app.bowl(20); });
  after(() => app.close());

  test('50 fans each get every ball, in order', async () => {
    const start = app.hub.latestSeq('demo');
    const fans = await Promise.all(range(1, 50).map(() => app.socket(`matchId=demo&since=${start}`)));
    await app.bowl(30);
    await until(() => fans.every((f) => f.seqs().length === 30), 5000, 'all balls');
    for (const f of fans) assert.deepEqual(f.seqs(), range(start + 1, start + 30));
    await Promise.all(fans.map((f) => f.close()));
  });

  test('a reconnecting fan gets missed balls first, then live ones, with no gap', async () => {
    const fan = await app.socket('matchId=demo');
    await app.bowl(5);
    await until(() => fan.seqs().length === 5);
    const last = fan.seqs().at(-1);
    await fan.close();
    await app.bowl(12);
    const [back] = await Promise.all([app.socket(`matchId=demo&since=${last}`), app.bowl(10)]); // balls keep coming during the replay
    await until(() => back.seqs().at(-1) === last + 22);
    assert.deepEqual(back.seqs(), range(last + 1, last + 22));
    await back.close();
  });

  test('joining at random moments never loses or repeats a ball', async () => {
    let bowling = true;
    const bowl = (async () => { while (bowling) { await app.bowl(1); await sleep(1); } })();
    const fans = [];
    for (let i = 0; i < 25; i++) {
      const since = Math.max(0, app.hub.latestSeq('demo') - Math.floor(Math.random() * 40));
      const fan = await app.socket(`matchId=demo&since=${since}`);
      fans.push({ fan, since });
      await sleep(Math.random() * 8);
    }
    bowling = false;
    await bowl;
    const latest = app.hub.latestSeq('demo');
    for (const { fan, since } of fans) {
      await until(() => fan.seqs().at(-1) === latest, 5000, 'catch up');
      assert.deepEqual(fan.seqs(), range(since + 1, latest));
      await fan.close();
    }
  });

  test('balls arriving out of order, or lost between servers, are put right', async () => {
    const fan = await app.socket('matchId=demo');
    const from = app.hub.latestSeq('demo');
    const { publish } = app.hub.bus;
    const held = [];
    // Balls travel through the bus, so hold them back there and shuffle them.
    app.hub.bus.publish = (e) => (e.kind === 'ball' ? held.push(e) : publish(e));
    await app.bowl(6);
    app.hub.bus.publish = publish;
    held.splice(2, 1); // ball 3 is lost for good
    for (const e of held.reverse()) publish(e);
    await until(() => fan.seqs().length === 6);
    assert.deepEqual(fan.seqs(), range(from + 1, from + 6));
    await fan.close();
  });

  test('unknown match and bad since are refused', async () => {
    for (const [query, code] of [['matchId=nope', 4404], ['matchId=demo&since=abc', 4400]]) {
      const { ws } = await app.socket(query);
      const closed = await new Promise((r) => (ws.readyState === 3 ? r(ws._closeCode) : ws.on('close', r)));
      assert.equal(closed, code);
    }
  });

  test('chat and leaderboard updates reach every fan', async () => {
    const fan = await app.socket('matchId=demo');
    const token = await app.fan('Meera');
    await app.post('/api/matches/demo/chat', { text: 'Come on!' }, token);
    const { nextOver } = (await app.get('/api/matches/demo')).body.match;
    await app.post('/api/matches/demo/predictions', { ...nextOver, bucket: '6-10' }, token);
    await until(() => fan.messages.some((m) => m.type === 'chat') && fan.messages.some((m) => m.type === 'leaderboard'));
    assert.equal(fan.messages.find((m) => m.type === 'chat').message.name, 'Meera');
    await fan.close();
  });

  test('the demo loops: seq keeps rising across matches, old matches are dropped', async () => {
    const seen = new Set();
    let before = app.hub.latestSeq('demo');
    while (seen.size < 5) {
      const ball = await app.bowl(1);
      assert.equal(ball.seq, ++before);
      if (ball.start) seen.add(ball.game);
    }
    await until(async () => (await app.db.Ball.distinct('game', { matchId: 'demo' })).length === 3, 3000, 'old matches to be dropped');
    assert.ok((await app.db.Ball.countDocuments()) < 900);
    const fan = await app.socket('matchId=demo&since=0');
    await until(() => fan.seqs().at(-1) === before);
    const seqs = fan.seqs();
    assert.deepEqual(seqs, range(seqs[0], before));
    await fan.close();
  });
});

test('the live clock bowls at least one ball every 3 seconds', async () => {
  const app = await startApp({ simulator: true });
  const fan = await app.socket('matchId=demo');
  await until(() => fan.seqs().length >= 5, 16_000, 'five balls');
  const times = fan.messages.filter((m) => m.type === 'ball').map((m) => m.at);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] < 3000, `gap of ${times[i] - times[i - 1]} ms`);
  await fan.close();
  await app.close();
});
