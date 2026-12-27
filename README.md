# Krikbuzz Live

A real-time cricket match centre built with the MERN stack (MongoDB, Express, React, Node): live scoreboard, ball-by-ball commentary, over predictions with a leaderboard, fan chat, and "Ask the match". A simulated T20 with id `demo` is always being played, one ball every 2.5 seconds.

**Live link:** https://krikbuzz-live-gp2x.onrender.com

All teams and players are invented.

## Run it

Needs Node 22 or newer. Without `MONGODB_URI` it starts a real MongoDB for you; the first start downloads it, which can take a few minutes.

```bash
npm ci
npm run build
npm start          # http://localhost:3000
```

Copy `.env.example` to `.env` to add an AI key and an admin account. For work on the interface, run `npm run dev` and `npm run dev:client` side by side.

## Deploy on Render

1. In MongoDB Atlas create a free M0 cluster in Singapore (next to the app), add a database user, and under **Network Access** allow `0.0.0.0/0`. Copy the connection string and put your password in it.
2. Push this repository to GitHub.
3. In Render choose **New > Blueprint** and pick the repository. `render.yaml` sets up the web service.
4. Enter `MONGODB_URI`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `GEMINI_API_KEY` when asked.
5. When it is live, check it from your computer:

```bash
npm run contract -- https://YOUR-APP.onrender.com
npm run loadtest -- https://YOUR-APP.onrender.com 50 30
```

A free Render service sleeps after 15 minutes without traffic and takes about a minute to wake. Point an uptime monitor at `/api/health` while it is being judged.

## What is built

| Requirement | How | Where |
|---|---|---|
| M1 Auth and roles | scrypt passwords, signed tokens, role read from the database on every request | `server/features/auth.js` |
| M2 Live feed | Each ball is one MongoDB transaction: ball, sequence number, score | `server/match/engine.js`, `shared/cricket.js` |
| M3 Realtime | WebSocket fan-out, in-order replay from `since` | `server/realtime/hub.js` |
| M4 Predictions | Saved, then checked again, so none slips in after the over starts; a unique index stops doubles | `server/features/predictions.js` |
| M5 Chat | 5 messages per 10 s, word list plus AI moderation, 422 when blocked | `server/features/chat.js`, `server/ai/moderation.js` |
| M6 AI | Commentary that never holds up a ball; Ask that never writes its own numbers | `server/ai/` |
| M7 Quality | Mobile first; loading, empty, error and offline states; keyboard and screen-reader support | `client/src/` |
| G1 Two instances | Redis pub/sub, a database lease so only one bowls | `server/realtime/bus.js`, `docker-compose.yml` |
| G2 Innings summary | Three highlights found by code, worded by AI, checked again | `server/ai/summary.js` |
| Bonus | Wicket push alerts, offline scorecard (PWA), voice questions | `server/features/push.js`, `client/src/sw.js`, `client/src/components/Ask.jsx` |

## Folders

```
client/    React app (Vite)
server/    Express app: routes/, models/ (Mongoose), match/, realtime/, features/, ai/
shared/    Scoring rules used by both
tests/     Run with npm test
scripts/   Checks for a live link
```

## API

Errors look like `{"error":{"code":"over_locked","message":"..."}}`.

| Route | Notes |
|---|---|
| `GET /api/health` | `{"status":"ok"}` |
| `POST /api/auth/signup`, `/api/auth/login` | `{token, user}`. Send the token as `Authorization: Bearer ...` |
| `GET /api/matches` | `{matches:[...]}` with `score`, `seq` and `nextOver` |
| `GET /api/matches/:id/balls?since=<seq>` | `{balls:[...]}`, every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Missed balls first, then live. Without `since` it starts at the next ball |
| `POST /api/matches/:id/predictions` | `{innings, over, bucket}`. **Overs count from 1.** 409 `over_locked` or `already_predicted` |
| `GET /api/matches/:id/leaderboard` | All time; `?scope=game` for the current match only |
| `POST /api/matches/:id/chat` | `{text}`. 422 blocked, 429 too fast |
| `POST /api/matches/:id/ask` | `{question}` gives `{answer, refused, lookups, asOf}` |
| `POST /api/matches/:id/simulate` | Admin only. Optional `{balls: 1-60, outcome: "six"}` |

Rules worth knowing: an over's runs include extras; an over starts with its first ball, even a wide; an over cut short by the end of an innings is scored on the runs made; an over that is never bowled is void. The demo keeps its last 8 matches of balls (about an hour and a half) and its sequence numbers never restart.

## Tests

`npm test` runs without a network or an AI key. It covers the scoring rules over 300 simulated matches, the API contract, races between predictions and balls, 50 clients, reconnecting at random moments, balls lost between servers, and an AI provider that invents numbers.

## AI limits

The free Gemini plan allows only a few hundred calls a day and the demo bowls about 34,000 balls, so one call writes 20 lines, lines are cached by the facts of the ball, and the demo cycles through 24 different matches. Lines written by AI are marked in the feed; the rest are plain factual lines until the cache fills. Chat messages are sent to the AI provider for moderation, and free plans may use that data for training.

More: [architecture](ARCHITECTURE.md), [walkthrough answers](docs/WALKTHROUGH.md).
