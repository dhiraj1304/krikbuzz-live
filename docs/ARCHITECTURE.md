# Architecture

```mermaid
flowchart LR
  subgraph Server["App server (one or more)"]
    Engine["Match engine<br/>one ball every 2.5 s"] --> Tx["One transaction:<br/>ball + score + predictions"]
    Tx --> Bus["Event bus"] --> Hub["WebSocket hub"]
    API["REST API"]
    AI["AI jobs"]
  end
  Tx <--> DB[(MongoDB)]
  API <--> DB
  Bus <--> Redis[(Redis, optional)]
  AI <--> LLM["Gemini / Groq / OpenRouter"]
  AI --> Bus
  Hub --> Fans["Fans' phones"]
  Fans --> API
```

## A ball's journey

1. The engine reads the match, asks the simulator for the next ball and applies it with `applyBall`.
2. In the same transaction it stores the ball with `last_seq + 1`, stores the new scorecard, and scores predictions if the over ended.
3. After the commit, the ball goes to every connected fan. A fan can never see a ball that a reconnect could not replay.
4. Slow work (AI, push alerts, leaderboard) starts after that and is never waited for.

## Decisions

**Scoring code is shared.** `shared/cricket.js` runs on the server and in the browser. The browser loads one scorecard and applies each ball itself, so a ball is under 1 KB on the wire and nobody has to refetch the scorecard.

**Balls are transactions.** Storing a ball changes three collections (matches, balls, predictions), so it is one MongoDB transaction. If two servers bowl at the same instant, both write the same match document, MongoDB reports a conflict to one of them, and its whole transaction runs again on the new score.

**Predictions are saved, then checked.** The prediction is written as `checking`, and then the match is read again. If the over still has not started, the prediction was stored before its first ball, and it becomes `pending`. If it has started, it is deleted and refused. Fans never wait for each other or for the ball. A unique index stops a second prediction for the same over.

**One server bowls.** Servers compete for a lease document in MongoDB. On a normal shutdown the lease is released at once, so a deploy does not pause the match. After a crash another server takes over within about 6 seconds.

**Redis is a shortcut, not a dependency.** Each server tells its own fans directly. If Redis is down, the other servers read new balls from the database twice a second.

**The simulator is deterministic.** The same match, innings and ball number give the same result. That makes it testable, and it lets the AI write lines for balls that are coming up.

**What is one document and what is not.** The scorecard is one document inside `matches`, because it is always read and written whole. Balls and predictions are their own collections, because they keep growing and are read in ranges.

**A real MongoDB for local work.** Transactions need a replica set. Atlas is one, and local runs and tests start a one-member replica set by themselves.

## Measured

On a 2-core machine, with the load generator on the same machine:

| Test | Result |
|---|---|
| 50 clients on each of 2 servers | first to last client: 4 ms |
| 1,000 clients on 1 server | first to last client: 41 ms |
| Bowling server restarted during play | longest gap 2.5 s, no ball lost |
| Bowling server killed during play | longest gap 5.0 s, no ball lost |
| Redis killed during play | longest gap 2.9 s, no ball lost |
| MongoDB down for 4 s during play | longest gap 6.7 s, no ball lost |
| 70 ms round trip to MongoDB | longest gap 2.7 s |
