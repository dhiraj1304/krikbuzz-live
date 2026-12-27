// The scoring rules. Pure functions with no I/O, used by BOTH the server (to
// score each ball) and the browser (to keep the scorecard live between
// refreshes), so the two can never disagree.

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;
export const BUCKETS = ['0-5', '6-10', '11+'];

const round2 = (n) => Math.round(n * 100) / 100;

export const oversText = (legalBalls) =>
  `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;

export const runRate = (runs, legalBalls) =>
  legalBalls ? round2((runs * BALLS_PER_OVER) / legalBalls) : 0;

export const strikeRate = (runs, balls) => (balls ? round2((runs * 100) / balls) : 0);

export const bucketFor = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for the neighbouring one, 0 otherwise. */
export function pointsFor(pick, overRuns) {
  const distance = Math.abs(BUCKETS.indexOf(pick) - BUCKETS.indexOf(bucketFor(overRuns)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

const emptyOver = (no) => ({ no, runs: 0, wickets: 0, legal: 0, conceded: 0, balls: [] });

function newInnings(teams, battingTeam, target = null) {
  return {
    team: battingTeam,
    bowlingTeam: 1 - battingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    deliveries: 0,
    extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
    batters: teams[battingTeam].players.map((name) => ({
      name, runs: 0, balls: 0, fours: 0, sixes: 0, status: 'yet to bat', how: null,
    })),
    striker: 0,
    nonStriker: 1,
    nextBatter: 2,
    bowlers: [],
    bowler: null,
    lastBowler: null,
    over: emptyOver(1),
    overs: [],
    fow: [],
    partnership: { runs: 0, balls: 0 },
    freeHit: false,
    target,
    closed: false,
  };
}

/** @param start {{game, overs, teams, toss, battingFirst, previous}} */
export function newGame(start) {
  const first = newInnings(start.teams, start.battingFirst);
  first.batters[0].status = first.batters[1].status = 'not out';
  return {
    game: start.game,
    overs: start.overs,
    teams: start.teams,
    toss: start.toss,
    battingFirst: start.battingFirst,
    previous: start.previous ?? null,
    innings: 1,
    inn: [first, null],
    status: 'live',
    result: null,
  };
}

export const currentInnings = (state) => state.inn[state.innings - 1];

export function scoreOf(state, innings = state.innings) {
  const inn = state.inn[innings - 1];
  const ballsLeft = state.overs * BALLS_PER_OVER - inn.legalBalls;
  const need = inn.target === null ? null : Math.max(0, inn.target - inn.runs);
  return {
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: oversText(inn.legalBalls),
    runRate: runRate(inn.runs, inn.legalBalls),
    target: inn.target,
    need,
    ballsLeft,
    requiredRate: need === null || !ballsLeft ? null : round2((need * BALLS_PER_OVER) / ballsLeft),
  };
}

const howOut = ({ kind, fielder }, bowler) => ({
  bowled: `b ${bowler}`,
  lbw: `lbw b ${bowler}`,
  caught: fielder === bowler ? `c & b ${bowler}` : `c ${fielder} b ${bowler}`,
  stumped: `st ${fielder} b ${bowler}`,
  'run out': `run out (${fielder})`,
}[kind]);

/** Short symbol shown on the over strip: 4, W, wd, nb, 2lb ... */
export function ballSymbol({ runs, extraType, wicket }) {
  if (wicket) return 'W';
  if (extraType === 'wide') return runs.extras > 1 ? `${runs.extras}wd` : 'wd';
  if (extraType === 'noball') return runs.bat ? `${runs.bat}nb` : 'nb';
  if (extraType === 'bye') return `${runs.extras}b`;
  if (extraType === 'legbye') return `${runs.extras}lb`;
  return String(runs.bat);
}

function resultOf(state) {
  const [a, b] = state.inn;
  const name = (i) => state.teams[i].name;
  const s = (n) => (n === 1 ? '' : 's');
  if (b.runs >= b.target) {
    const left = MAX_WICKETS - b.wickets;
    return { winner: b.team, text: `${name(b.team)} won by ${left} wicket${s(left)}` };
  }
  if (b.runs === a.runs) return { winner: null, text: 'Match tied' };
  const margin = a.runs - b.runs;
  return { winner: a.team, text: `${name(a.team)} won by ${margin} run${s(margin)}` };
}

/**
 * Apply one delivery. Never mutates its input.
 *
 * delivery: { bowler, runs:{bat,extras}, extraType, wicket:{kind,player,fielder}|null, ...colour }
 * returns { state, ball } where `ball` is the delivery plus everything derived
 * from it (over, label, score after the ball, over/innings/match endings).
 */
export function applyBall(prev, delivery) {
  if (prev.status !== 'live') throw new Error('match is over');
  const state = structuredClone(prev);
  const inn = currentInnings(state);
  const { extraType = null, wicket = null } = delivery;
  const bat = delivery.runs.bat;
  const extras = delivery.runs.extras;
  const total = bat + extras;
  const legal = extraType !== 'wide' && extraType !== 'noball';

  const striker = inn.batters[inn.striker];
  const nonStriker = inn.batters[inn.nonStriker];
  const wasFreeHit = inn.freeHit;

  // --- bowler
  if (inn.bowler === null) {
    if (delivery.bowler === inn.lastBowler) throw new Error('a bowler cannot bowl consecutive overs');
    inn.bowler = delivery.bowler;
  } else if (inn.bowler !== delivery.bowler) {
    throw new Error('bowler changed mid-over');
  }
  let bowler = inn.bowlers.find((b) => b.name === inn.bowler);
  if (!bowler) {
    bowler = { name: inn.bowler, balls: 0, runs: 0, wickets: 0, maidens: 0, dots: 0 };
    inn.bowlers.push(bowler);
  }
  // Byes and leg byes are not charged to the bowler; wides and no-balls are.
  const conceded = extraType === 'bye' || extraType === 'legbye' ? 0 : total;
  bowler.runs += conceded;
  if (legal) bowler.balls += 1;
  if (total === 0) bowler.dots += 1;

  // --- batter (a wide is not a ball faced, a no-ball is)
  if (extraType !== 'wide') striker.balls += 1;
  striker.runs += bat;
  if (bat === 4) striker.fours += 1;
  if (bat === 6) striker.sixes += 1;

  // --- team totals
  const overNo = inn.over.no;
  inn.deliveries += 1;
  inn.runs += total;
  if (extraType) inn.extras[extraType] += extras;
  if (legal) inn.legalBalls += 1;
  inn.partnership.runs += total;
  if (extraType !== 'wide') inn.partnership.balls += 1;
  inn.over.runs += total;
  inn.over.conceded += conceded;
  if (legal) inn.over.legal += 1;
  inn.freeHit = extraType === 'noball' || (wasFreeHit && !legal);

  const label = `${overNo - 1}.${legal ? inn.over.legal : inn.over.legal + 1}`;

  // --- running between the wickets
  const ran = extraType === 'wide' ? extras - 1 : extraType === 'noball' ? bat : total;
  if (ran % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

  // --- wicket
  if (wicket) {
    const outIdx = inn.batters.findIndex((b) => b.name === wicket.player);
    if (outIdx !== inn.striker && outIdx !== inn.nonStriker) throw new Error('dismissed player is not batting');
    inn.wickets += 1;
    inn.over.wickets += 1;
    if (wicket.kind !== 'run out') bowler.wickets += 1;
    inn.batters[outIdx].status = 'out';
    inn.batters[outIdx].how = howOut(wicket, inn.bowler);
    inn.fow.push({ wicket: inn.wickets, runs: inn.runs, over: oversText(inn.legalBalls), player: wicket.player });
    inn.partnership = { runs: 0, balls: 0 };
    if (inn.wickets < MAX_WICKETS) {
      const next = inn.nextBatter++;
      inn.batters[next].status = 'not out';
      if (outIdx === inn.striker) inn.striker = next; else inn.nonStriker = next;
    }
  }

  const ball = {
    ...delivery,
    extraType,
    wicket,
    runs: { bat, extras, total },
    game: state.game,
    innings: state.innings,
    over: overNo,
    ball: legal ? inn.over.legal : inn.over.legal + 1,
    label,
    legal,
    freeHit: wasFreeHit,
    batter: striker.name,
    nonStriker: nonStriker.name,
    battingTeam: state.teams[inn.team].short,
  };
  inn.over.balls.push(ballSymbol(ball));
  ball.score = scoreOf(state);

  // --- endings
  const overDone = inn.over.legal === BALLS_PER_OVER;
  const inningsDone =
    inn.wickets === MAX_WICKETS ||
    inn.legalBalls === state.overs * BALLS_PER_OVER ||
    (inn.target !== null && inn.runs >= inn.target);

  if (overDone || inningsDone) {
    const { runs, wickets, balls } = inn.over;
    if (overDone && inn.over.conceded === 0) bowler.maidens += 1;
    inn.overs.push({ no: overNo, runs, wickets, balls, bowler: inn.bowler, score: inn.runs, down: inn.wickets });
    ball.overEnd = { innings: state.innings, over: overNo, runs, wickets, bucket: bucketFor(runs) };
    inn.over = emptyOver(overNo + 1);
    inn.lastBowler = inn.bowler;
    inn.bowler = null;
    if (overDone) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  }
  if (inningsDone) {
    inn.closed = true;
    ball.inningsEnd = { innings: state.innings, runs: inn.runs, wickets: inn.wickets, overs: oversText(inn.legalBalls) };
    if (state.innings === 1) {
      state.innings = 2;
      state.inn[1] = newInnings(state.teams, 1 - inn.team, inn.runs + 1);
      state.inn[1].batters[0].status = state.inn[1].batters[1].status = 'not out';
    } else {
      state.status = 'completed';
      state.result = resultOf(state);
      ball.result = state.result;
    }
  }
  return { state, ball };
}

/** The over fans can still predict: the first one that has not started yet. */
export function nextOpenOver(state) {
  if (state.status !== 'live') return null;
  const inn = currentInnings(state);
  const started = inn.over.balls.length > 0;
  const over = started ? inn.over.no + 1 : inn.over.no;
  if (over > state.overs) return state.innings === 1 ? { innings: 2, over: 1 } : null;
  return { innings: state.innings, over };
}

/** Has this over already started (or can it no longer happen)? */
export function overStarted(state, innings, over) {
  if (state.status !== 'live') return true;
  if (innings !== state.innings) return innings < state.innings;
  const cur = currentInnings(state).over;
  return over < cur.no || (over === cur.no && cur.balls.length > 0);
}
