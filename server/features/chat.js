import { HttpError, badRequest } from '../errors.js';

const view = (m) => ({ id: String(m._id), userId: String(m.userId), name: m.name, text: m.text, at: m.createdAt.toISOString() });
const blocked = () => new HttpError(422, 'message_blocked', 'That message breaks the chat rules, so it was not sent. Keep it about the cricket.');

export function createChat({ ChatMessage, bus, limiter, moderation }) {
  async function hide(matchId, id) {
    await ChatMessage.updateOne({ _id: id }, { $set: { hidden: true } });
    bus.publish({ kind: 'message', matchId, message: { type: 'chat_removed', matchId, id: String(id) } });
  }

  async function send(matchId, user, body = {}) {
    const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u001f]/g, ' ').trim() : '';
    if (!text) throw badRequest('Write a message first.');
    if (text.length > 280) throw badRequest('Keep messages under 280 characters.');
    if (moderation.local(text) === 'block') throw blocked();
    const slot = await limiter.hit(`chat:${user._id}`, 5, 10_000);
    if (!slot.allowed) {
      const seconds = Math.ceil(slot.retryAfterMs / 1000);
      throw new HttpError(429, 'slow_down', `You can send 5 messages every 10 seconds. Try again in ${seconds} s.`, { retryAfter: seconds });
    }
    const { verdict, late } = await moderation.withAI(text);
    if (verdict === 'block') throw blocked();
    const saved = await ChatMessage.create({ matchId, userId: user._id, name: user.name, text });
    const message = view(saved);
    bus.publish({ kind: 'message', matchId, message: { type: 'chat', matchId, message } });
    // The model was too slow to hold the message for. If it objects, take it down.
    late?.then((v) => v === 'block' && hide(matchId, saved._id)).catch(() => {});
    return message;
  }

  async function recent(matchId, limit = 50) {
    const rows = await ChatMessage.find({ matchId, hidden: false }).sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
    return rows.reverse().map(view);
  }
  return { send, recent };
}
