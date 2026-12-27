import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBall, newGame, pointsFor, bucketFor, currentInnings, nextOpenOver, overStarted, runRate, oversText } from '../shared/cricket.js';
import { startGame, nextDelivery } from '../server/match/simulator.js';

const fresh = (overs = 20, game = 1) => newGame(startGame({ matchId: 't', game, overs }));
const bowlerOf = (s, i = 5) => s.teams[currentInnings(s).bowlingTeam].players[i];
const ball = (s, over = {}) => ({ bowler: currentInnings(s).bowler ?? bowlerOf(s), runs: { bat: 0, extras: 0 }, extraType: null, wicket: null, ...over });
const bowl = (s, over) => applyBall(s, ball(s, over));

test('wides and no-balls add runs but are not legal balls', () => {
  let s = fresh();
  ({ state: s } = bowl(s, { extraType: 'wide', runs: { bat: 0, extras: 1 } }));
  ({ state: s } = bowl(s, { extraType: 'noball', runs: { bat: 4, extras: 1 } }));
  const inn = currentInnings(s);
  assert.equal(inn.runs, 6);
  assert.equal(inn.legalBalls, 0);
  assert.equal(inn.batters[0].runs, 4);
  assert.equal(inn.batters[0].balls, 1, 'no-ball is a ball faced, wide is not');
  assert.equal(inn.bowlers[0].runs, 6);
  assert.equal(inn.freeHit, true);
});

test('leg byes count for the team only', () => {
  const { state } = bowl(fresh(), { extraType: 'legbye', runs: { bat: 0, extras: 1 } });
  const inn = currentInnings(state);
  assert.deepEqual([inn.runs, inn.batters[0].runs, inn.bowlers[0].runs, inn.legalBalls], [1, 0, 0, 1]);
  assert.equal(inn.striker, 1, 'odd runs rotate strike');
});

test('strike rotates on odd runs and at the end of the over', () => {
  let s = fresh();
  ({ state: s } = bowl(s, { runs: { bat: 1, extras: 0 } }));
  assert.equal(currentInnings(s).striker, 1);
  for (let i = 0; i < 4; i++) ({ state: s } = bowl(s));
  const { state, ball: last } = bowl(s);
  assert.equal(currentInnings(state).striker, 0);
  assert.deepEqual(last.overEnd, { innings: 1, over: 1, runs: 1, wickets: 0, bucket: '0-5' });
  assert.equal(last.label, '0.6');
  assert.equal(last.score.overs, '1.0');
});

test('a run out is not credited to the bowler', () => {
  const s = fresh();
  const { state } = bowl(s, { wicket: { kind: 'run out', player: s.teams[currentInnings(s).team].players[1], fielder: 'X' } });
  const inn = currentInnings(state);
  assert.deepEqual([inn.wickets, inn.bowlers[0].wickets, inn.nonStriker], [1, 0, 2]);
});

test('no bowler bowls two overs in a row', () => {
  let s = fresh();
  for (let i = 0; i < 6; i++) ({ state: s } = bowl(s));
  assert.throws(() => bowl(s), /consecutive/);
});

test('run rate uses legal balls, not decimal overs', () => {
  assert.equal(runRate(45, 33), 8.18); // 5.3 overs is 5.5 overs, not 5.3
  assert.equal(oversText(33), '5.3');
});

test('prediction buckets and points', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 30].map(bucketFor), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  assert.equal(pointsFor('6-10', 8), 10);
  assert.equal(pointsFor('0-5', 8), 3);
  assert.equal(pointsFor('11+', 8), 3);
  assert.equal(pointsFor('0-5', 15), 0);
});

test('an over locks as soon as its first ball is bowled, even a wide', () => {
  let s = fresh();
  assert.deepEqual(nextOpenOver(s), { innings: 1, over: 1 });
  assert.equal(overStarted(s, 1, 1), false);
  ({ state: s } = bowl(s, { extraType: 'wide', runs: { bat: 0, extras: 1 } }));
  assert.equal(overStarted(s, 1, 1), true);
  assert.deepEqual(nextOpenOver(s), { innings: 1, over: 2 });
});

test('300 full simulated matches always add up', () => {
  let totals = 0;
  for (let game = 1; game <= 300; game++) {
    let s = fresh(20, game);
    let n = 0;
    while (s.status === 'live') {
      const before = JSON.stringify(s);
      const { state } = applyBall(s, nextDelivery(s, { matchId: 't' }));
      if (n % 40 === 0) assert.equal(JSON.stringify(s), before, 'applyBall must not mutate its input');
      s = state;
      assert.ok(++n < 500, 'match must end');
    }
    for (const inn of s.inn) {
      const extras = Object.values(inn.extras).reduce((a, b) => a + b, 0);
      const byes = inn.extras.bye + inn.extras.legbye;
      const sum = (list, key) => list.reduce((a, b) => a + b[key], 0);
      assert.equal(sum(inn.batters, 'runs') + extras, inn.runs);
      assert.equal(sum(inn.bowlers, 'runs') + byes, inn.runs);
      assert.equal(sum(inn.overs, 'runs'), inn.runs);
      assert.equal(sum(inn.bowlers, 'balls'), inn.legalBalls);
      assert.equal(inn.fow.length, inn.wickets);
      assert.equal(inn.batters.filter((b) => b.status === 'out').length, inn.wickets);
      assert.ok(inn.legalBalls <= 120 && inn.wickets <= 10);
      assert.ok(inn.bowlers.every((b) => b.balls <= 24), 'four overs per bowler');
      totals += inn.runs;
    }
    assert.ok(s.result.text);
  }
  const average = totals / 600;
  assert.ok(average > 125 && average < 200, `average innings ${average} should look like a T20`);
});

test('the simulator is deterministic', () => {
  const s = fresh();
  assert.deepEqual(nextDelivery(s, { matchId: 't' }), nextDelivery(s, { matchId: 't' }));
});
