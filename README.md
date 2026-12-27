# Krikbuzz Live

A real-time cricket match centre built with the MERN stack (MongoDB, Express, React, Node): live scoreboard, ball-by-ball commentary, over predictions with a leaderboard, fan chat, and "Ask the match". A simulated T20 with id `demo` is always being played, one ball every 2.5 seconds.

**Live link:** https://krikbuzz-live-gp2x.onrender.com

All teams and players are invented.

## Test logins

These accounts exist only for judging.

| Role | Email | Password | Can do |
|---|---|---|---|
| Fan | `fan@krikbuzz.test` | `TestFan2026` | Predict and chat |
| Admin | `judge@krikbuzz.test` | `JudgeDemo2026` | Also bowl extra balls, from the Live tab or `POST /api/matches/demo/simulate` |

You can also create your own fan account with **Log in**.

## Setup

Needs Node 22 or newer. Without `MONGODB_URI` it starts a real MongoDB for you; the first start downloads it, which can take a few minutes.

```bash
npm ci
npm run build
npm start          # http://localhost:3000
```

Settings go in a `.env` file. Copy `.env.example` to `.env` and fill in what you need; everything is optional on your own computer.

| Setting | What it is |
|---|---|
| `MONGODB_URI` | MongoDB Atlas connection string. Required when hosted |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account, created at start-up |
| `GEMINI_API_KEY` | Turns on the AI features. `GROQ_API_KEY` and `OPENROUTER_API_KEY` also work |
| `JWT_SECRET` | Signs logins. Generated and stored in the database when empty |
| `REDIS_URL` | Only needed to run more than one server |

For work on the interface, run `npm run dev` and `npm run dev:client` side by side.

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

## Feature status

| Feature | Status | How it works | Where |
|---|---|---|---|
| M1 Auth and roles | Done | scrypt passwords, signed tokens, role read from the database on each request that needs a login | `server/features/auth.js` |
| M2 Live feed | Done | Each ball is one MongoDB transaction: ball, sequence number, score | `server/match/engine.js`, `shared/cricket.js` |
| M3 Realtime | Done | WebSocket fan-out, in-order replay from `since` | `server/realtime/hub.js` |
| M4 Predictions | Done | Saved, then checked again, so none slips in after the over starts; a unique index stops doubles | `server/features/predictions.js` |
| M5 Fan chat | Done | 5 messages per 10 s, word list plus AI moderation, 422 when blocked | `server/features/chat.js`, `server/ai/moderation.js` |
| M6 AI | Done | Commentary that never holds up a ball; Ask that never writes its own numbers | `server/ai/` |
| M7 Product quality | Done | Mobile first; loading, empty, error and offline states; keyboard and screen-reader support | `client/src/` |
| G1 Two instances | Done, not used on the live link | Redis pub/sub and a database lease so only one bowls. Tested with two servers on one machine; the live link runs one | `server/realtime/bus.js`, `docker-compose.yml` |
| G2 Innings summary | Done | Three highlights found by code, worded by AI, checked again | `server/ai/summary.js` |
| Bonus: offline scorecard | Done | Installable PWA that opens the last score without a network | `client/src/sw.js` |
| Bonus: wicket alerts | Done, not yet tried on a real phone | Browser push notifications | `server/features/push.js` |
| Bonus: voice questions | Done, needs a browser with speech recognition such as Chrome | "Speak" button on the Ask tab | `client/src/components/Ask.jsx` |

Known limits: the match is simulated, live updates need a network that allows WebSockets, and the Docker Compose file has not been run end to end.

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

`npm test` needs no AI key. The first run downloads MongoDB. It covers the scoring rules over 300 simulated matches, the API contract, races between predictions and balls, 50 clients, reconnecting at random moments, balls lost between servers, and an AI provider that is overloaded, slow or invents numbers.

## AI usage log

**In building this project.** Claude (Anthropic) wrote most of the code, tests and documents here, from the problem statement and my instructions. Commits by "Claude" are that work as delivered.

| 27 Dec | What I asked for | What Claude did | What I did |
|---|---|---|---|
| 8:25 pm | Build the project from the problem statement | Wrote a first full version on Postgres, with tests | Shared the brief |
| 9:00 pm | Use the MERN stack instead | Rewrote the data layer for MongoDB and tested it again | Chose the stack |
| 9:20 pm | Help running it | Gave setup steps | Set up Atlas and the Gemini key, ran it on my laptop |
| 9:48 pm | Help with the errors in my log | Found that Gemini was overloaded (503) and added a backup model | Applied, committed and pushed the fix |
| 10:33 pm | Help deploying | Gave Render steps | Deployed it |
| 10:43 pm | Check against the submission list | Added the missing README and architecture sections, fixed a test | Added the live link, moved the architecture file |

**Inside the app.** Gemini 3.5 Flash-Lite, with 3.1 Flash-Lite as a backup.

| Used for | What it may do | What stops mistakes |
|---|---|---|
| Commentary | Write one line per ball | Lines with a number, player or result that is not in the ball data are dropped |
| Ask the match | Choose which lookups to run | Our code reads the scorecard and writes the answer |
| Chat moderation | Say block or allow | A word list always runs first |
| Innings summary | Reword three highlights | Each sentence is checked against its own facts |

The free Gemini plan allows only a few hundred calls a day for each model and the demo bowls about 34,000 balls, so one call writes 20 lines, lines are cached by the facts of the ball, and the demo cycles through 24 different matches. Lines written by AI are marked in the feed; the rest are plain factual lines until the cache fills. Chat messages are sent to the AI provider for moderation, and free plans may use that data for training.

More: [architecture](ARCHITECTURE.md), [walkthrough answers](docs/WALKTHROUGH.md).
