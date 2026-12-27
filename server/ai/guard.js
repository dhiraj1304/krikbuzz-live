// Checks AI text against the facts it was given. Anything that fails is thrown
// away and the plain factual line stays, so a wrong number cannot reach a fan.
const WORDS = { zero: 0, two: 2, three: 3, five: 5, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, 'half-century': 50, century: 100 };

export function numbersIn(text) {
  const found = (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  for (const [word, value] of Object.entries(WORDS)) if (new RegExp(`\\b${word}\\b`, 'i').test(text)) found.push(value);
  return found;
}

/** Every number anywhere inside a facts object. */
export function numbersFrom(facts) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === 'number') out.add(v);
    else if (typeof v === 'string') numbersIn(v).forEach((n) => out.add(n));
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

export const inventedNumbers = (text, facts) => {
  const allowed = numbersFrom(facts);
  return numbersIn(text).filter((n) => !allowed.has(n));
};

/** Names a player who is in the match but not in these facts. */
export function wrongPlayer(text, allPlayers, facts) {
  const known = JSON.stringify(facts).toLowerCase();
  return allPlayers.find((name) => name.split(' ').some((part) =>
    part.length > 2 && new RegExp(`\\b${part}\\b`, 'i').test(text) && !new RegExp(`\\b${part}\\b`, 'i').test(known))) ?? null;
}

const clean = (text) => String(text ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim();

/** @returns the cleaned line, or null if it says something the ball data does not. */
export function checkCommentary(raw, facts, allPlayers) {
  const text = clean(raw);
  if (text.length < 8 || text.length > 180) return null;
  if (inventedNumbers(text, facts).length) return null;
  if (wrongPlayer(text, allPlayers, facts)) return null;
  const t = text.replace(/mid-?\s?wicket|over the wicket|round the wicket|wicket-?\s?keeper/gi, ' ');
  if (/\b(six|sixer|maximum)\b/i.test(t) && facts.runsOffBat !== 6) return null;
  if (/\b(four|boundary)\b/i.test(t) && ![4, 6].includes(facts.runsOffBat) && facts.extraRuns < 4) return null;
  if (/\b(wicket|gone|dismissed|departs|stumped|castled|bowled him|bowled her|plumb)\b/i.test(t) && !facts.wicket) return null;
  if (/\bfree hit\b/i.test(t) && !facts.freeHit && facts.extra !== 'noball') return null;
  return text;
}

export function checkSentence(raw, facts, allPlayers, max = 200) {
  const text = clean(raw);
  if (text.length < 8 || text.length > max) return null;
  return inventedNumbers(text, facts).length || wrongPlayer(text, allPlayers, facts) ? null : text;
}
