// Wicket alerts through the browser's own push service.
import * as webpush from 'web-push';
import { storedSecret } from '../db.js';
import { badRequest } from '../errors.js';

// Subscriptions carry a URL we will later POST to, so only real push services are accepted.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];

export async function createPush({ db, config, log = console }) {
  const keys = JSON.parse(await storedSecret(db, 'vapid_keys', () => JSON.stringify(webpush.generateVAPIDKeys())));
  webpush.setVapidDetails(`mailto:${config.adminEmail ?? 'admin@example.com'}`, keys.publicKey, keys.privateKey);

  async function subscribe(matchId, sub) {
    let host = '';
    try { const url = new URL(sub?.endpoint); host = url.protocol === 'https:' ? url.hostname : ''; } catch { /* handled below */ }
    if (!PUSH_HOSTS.some((p) => p.test(host)) || !sub.keys?.p256dh || !sub.keys?.auth) throw badRequest('That is not a valid push subscription.');
    const clean = { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } };
    await db.PushSubscription.updateOne({ endpoint: clean.endpoint }, { $set: { matchId, subscription: clean } }, { upsert: true });
  }
  const unsubscribe = (endpoint) => db.PushSubscription.deleteOne({ endpoint: String(endpoint ?? '') });

  async function onBall(ball) {
    if (!ball.wicket) return;
    const subs = await db.PushSubscription.find({ matchId: ball.matchId }).lean();
    if (!subs.length) return;
    const payload = JSON.stringify({
      title: `Wicket! ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`,
      body: ball.commentary, tag: `wicket-${ball.matchId}`, url: `/?match=${ball.matchId}`,
    });
    await Promise.allSettled(subs.map(async ({ endpoint, subscription }) => {
      try {
        await webpush.sendNotification(subscription, payload, { TTL: 60, urgency: 'high', timeout: 5000 });
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) await unsubscribe(endpoint);
        else log.warn('[push]', err.statusCode ?? err.message);
      }
    }));
  }
  return { publicKey: keys.publicKey, subscribe, unsubscribe, onBall };
}
