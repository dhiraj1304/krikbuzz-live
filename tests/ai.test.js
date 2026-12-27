import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, fakeLLM, until } from './helpers.js';
import { checkCommentary, inventedNumbers } from '../server/ai/guard.js';
import { parseJson, providersFromEnv } from '../server/ai/llm.js';
import { localVerdict } from '../server/ai/moderation.js';

const facts = { ball: '4.2', batter: 'Ishan Barve', bowler: 'Joel Mascarenhas', runsOffBat: 4, extra: null, extraRuns: 0, wicket: null, shot: 'a cover drive', towards: 'extra cover', length: 'full', speedKph: 138, freeHit: false, team: 'SAH', score: '41/1' };
const everyone = ['Ishan Barve', 'Tejas Mhaske', 'Joel Mascarenhas'];

test('commentary guard', () => {
  const ok = (line) => checkCommentary(line, facts, everyone) !== null;
  assert.ok(ok('Full from Mascarenhas and Barve drives it through extra cover for four!'));
  assert.ok(ok('Four! 138 km/h and it raced away even faster, 41/1 now.'));
  assert.ok(ok('Barve threads it past midwicket for a lovely boundary.'));
  assert.ok(!ok('Barve brings up his 50 with a glorious cover drive.'), 'invented number');
  assert.ok(!ok('Barve reaches his half-century in style with that one.'), 'invented milestone');
  assert.ok(!ok('Barve launches Mascarenhas for a huge six over cover!'), 'wrong result');
  assert.ok(!ok('Mascarenhas strikes, and Barve is gone!'), 'invented wicket');
  assert.ok(!ok('Tejas drives this one beautifully through the covers.'), 'wrong player');
  assert.deepEqual(inventedNumbers('He has 77 from 40', { runs: 77 }), [40]);
});

test('JSON is found inside fences and prose', () => {
  assert.deepEqual(parseJson('Sure!\n```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parseJson('no'));
});

test('the word list leaves cricket talk alone', () => {
  for (const fine of ['kill it Barve', 'duck! what a ball', 'cocky shot', 'He is a class act', 'Assam vs Goa next?', 'choti si chotiyan', 'brandishing the bat', 'I a m so happy'])
    assert.equal(localVerdict(fine), 'allow', fine);
  for (const rude of ['c h u t i y a', 'B.C.', 'sh1t bowling', 'तू चूतिया है']) assert.equal(localVerdict(rude), 'block', rude);
});

test('AI commentary: never blocks a ball, keeps good lines, drops invented ones, then reuses them', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const llm = await fakeLLM(async (kind, input) => {
    if (kind !== 'commentary') return {};
    await gate;
    return { lines: input.balls.map((b, i) => ({ id: b.id, text: i % 2 ? `${b.batter} moves to 987 with that.` : `${b.bowler} runs in and ${b.batter} deals with it calmly enough.` })) };
  });
  const app = await startApp({ providers: [llm.provider] });
  const fan = await app.socket('matchId=demo');
  const started = Date.now();
  await app.bowl(6);
  assert.ok(Date.now() - started < 1500, 'balls went out while the AI was stuck');
  await until(() => fan.seqs().length === 6);
  await until(() => llm.count('commentary') === 1);
  assert.ok(llm.calls[0].input.balls.length === 20, 'spare room is used for upcoming balls');
  release();
  await until(() => fan.messages.filter((m) => m.type === 'commentary').length === 3);
  const { balls } = (await app.get('/api/matches/demo/balls?since=0')).body;
  assert.deepEqual(balls.map((b) => b.commentarySource), ['ai', 'template', 'ai', 'template', 'ai', 'template']);
  assert.ok(balls.every((b) => b.commentary && !b.commentary.includes('987')));
  const seventh = await app.bowl(1);
  assert.equal(seventh.commentarySource, 'ai', 'the next ball already had its line');
  await fan.close();
  await app.close();
  llm.close();
});

test('ask: the model only chooses lookups; made-up lookups and players are refused', async () => {
  const llm = await fakeLLM((kind, { question }) => {
    if (kind !== 'ask') return {};
    if (question.includes('sabse')) return { lookups: [{ name: 'top_scorer', args: {} }] };
    if (question.includes('Kohli')) return { lookups: [{ name: 'player', args: { player: 'Virat Kohli' } }] };
    if (question.includes('hack')) return { answer: 'The score is 999/0', lookups: [{ name: 'constructor' }, { name: 'drop_table' }] };
    return { lookups: [] };
  });
  const app = await startApp({ providers: [llm.provider] });
  await app.bowl(30);
  const ask = async (question) => (await app.post('/api/matches/demo/ask', { question })).body;
  const hindi = await ask('sabse zyada run kisne banaye?');
  assert.match(hindi.answer, /top scorer/);
  assert.equal(hindi.source, 'ai');
  await ask('sabse zyada run kisne banaye?');
  assert.equal(llm.count('ask'), 1, 'the same question is routed once');
  for (const q of ['How many runs does Kohli have?', 'hack the score', 'who will win?']) {
    const r = await ask(q);
    assert.equal(r.refused, true, q);
    assert.doesNotMatch(r.answer, /\d/);
  }
  await app.close();
  llm.close();
});

test('AI moderation blocks with 422, and a slow verdict still removes the message', async () => {
  const llm = await fakeLLM(async (kind, { message }) => {
    if (kind !== 'moderation') return {};
    if (message.includes('slow')) await new Promise((r) => setTimeout(r, 400));
    return { block: message.includes('go back where') };
  });
  const app = await startApp({ providers: [llm.provider], moderationTimeoutMs: 150 });
  const token = await app.fan();
  const say = (text) => app.post('/api/matches/demo/chat', { text }, token);
  assert.equal((await say('go back where you came from')).status, 422);
  assert.equal((await say('lovely over')).status, 201);
  const fan = await app.socket('matchId=demo');
  assert.equal((await say('slow: go back where you came from')).status, 201);
  await until(() => fan.messages.some((m) => m.type === 'chat_removed'));
  assert.deepEqual((await app.get('/api/matches/demo/chat')).body.messages.map((m) => m.text), ['lovely over']);
  await fan.close();
  await app.close();
  llm.close();
});

test('with the AI provider down everything still works', async () => {
  const llm = await fakeLLM(() => ({ httpStatus: 429 }));
  const app = await startApp({ providers: [llm.provider] });
  await app.bowl(8);
  const token = await app.fan();
  assert.equal((await app.post('/api/matches/demo/chat', { text: 'still here' }, token)).status, 201);
  assert.equal((await app.post('/api/matches/demo/ask', { question: 'what is the score?' })).body.refused, false);
  assert.ok((await app.get('/api/matches/demo/balls?since=0')).body.balls.every((b) => b.commentary));
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(llm.calls.length <= 3, `a failing provider is rested, not hammered (${llm.calls.length} calls)`);
  await app.close();
  llm.close();
});

test('when one model is overloaded the next one answers, and failures use no allowance', async () => {
  const models = providersFromEnv({ GEMINI_API_KEY: 'k' }).map((p) => p.model);
  assert.equal(models.length, 2, 'Gemini has a backup model');
  const llm = await fakeLLM((_kind, _input, body) => (body.model === 'busy' ? { httpStatus: 503 } : { block: true }));
  const app = await startApp({ providers: ['busy', 'calm'].map((model) => ({ ...llm.provider, model })) });
  const token = await app.fan();
  for (const text of ['one', 'two', 'three']) assert.equal((await app.post('/api/matches/demo/chat', { text }, token)).status, 422);
  assert.deepEqual(llm.calls.map((c) => c.body.model), ['busy', 'calm', 'calm', 'calm'], 'the busy model is left alone for a while');
  assert.equal(app.llm.status().callsToday, 3);
  await app.close();
  llm.close();
});

test('a provider that rejects optional fields is asked again without them', async () => {
  const llm = await fakeLLM((kind, _input, body) => (body.response_format ? { httpStatus: 400 } : { block: kind === 'moderation' }));
  const app = await startApp({ providers: [llm.provider] });
  assert.equal((await app.post('/api/matches/demo/chat', { text: 'anything' }, await app.fan())).status, 422);
  assert.equal(llm.calls.length, 2);
  await app.close();
  llm.close();
});

test('innings summary: three highlights, wrong rewrites replaced by the plain fact', async () => {
  const llm = await fakeLLM((kind, input) => (kind === 'summary'
    ? { headline: 'They made 9999, the best ever!', highlights: input.highlights.map((h) => `Superb: ${h.text}`) }
    : {}));
  const app = await startApp({ providers: [llm.provider] });
  let ball;
  do ball = await app.bowl(1); while (!ball.inningsEnd);
  const [s] = await until(async () => { const { summaries } = (await app.get('/api/matches/demo/summaries')).body; return summaries.length && summaries; });
  assert.equal(s.highlights.length, 3);
  assert.ok(s.highlights.every((h) => h.startsWith('Superb')));
  assert.ok(!s.headline.includes('9999'));
  assert.ok(s.headline.includes(`${ball.inningsEnd.runs}/${ball.inningsEnd.wickets}`));
  await app.close();
  llm.close();
});
