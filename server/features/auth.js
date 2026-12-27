import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { isDuplicate, storedSecret } from '../db.js';
import { HttpError, badRequest } from '../errors.js';

const scryptAsync = promisify(scrypt);
const publicUser = ({ _id, email, name, role }) => ({ id: String(_id), email, name, role });

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function checkPassword(password, stored) {
  const [, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, 'base64'), 32), expected);
}

export async function createAuth({ db, config, limiter }) {
  const secret = config.jwtSecret ?? (await storedSecret(db, 'jwt_secret', () => randomBytes(48).toString('base64url')));
  // Compared against when the email is unknown, so timing does not reveal who has an account.
  const decoy = await hashPassword(randomUUID());

  const issue = (user) => ({
    token: jwt.sign({ sub: String(user._id) }, secret, { algorithm: 'HS256', expiresIn: '7d' }),
    user: publicUser(user),
  });

  async function insertUser({ email, password, name, role }) {
    try {
      return await db.User.create({ email, name, passwordHash: await hashPassword(password), role });
    } catch (err) {
      if (isDuplicate(err)) return null; // the unique index decides, so two sign-ups cannot race
      throw err;
    }
  }

  async function signup(body = {}) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw badRequest('Enter a valid email address.');
    if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 200) {
      throw badRequest('Use a password of at least 6 characters.');
    }
    if (!name || name.length > 40) throw badRequest('Enter a name of up to 40 characters.');
    // Any "role" in the body is ignored: sign-up only ever makes fans.
    const user = await insertUser({ email, password: body.password, name, role: 'fan' });
    if (!user) throw new HttpError(409, 'email_taken', 'That email already has an account. Log in instead.');
    return issue(user);
  }

  async function login(body = {}, ip = '') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || typeof body.password !== 'string') throw badRequest('Enter your email and password.');
    const user = await db.User.findOne({ email }).lean();
    const ok = await checkPassword(body.password, user?.passwordHash ?? decoy);
    if (!user || !ok) {
      const attempt = await limiter.hit(`login:${ip}:${email}`, 10, 15 * 60_000);
      if (!attempt.allowed) throw new HttpError(429, 'too_many_attempts', 'Too many wrong passwords. Try again in 15 minutes.');
      throw new HttpError(401, 'bad_credentials', 'Email or password is wrong.');
    }
    return issue(user);
  }

  /** The role always comes from the database, never from the token or the client. */
  async function userFrom(req) {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return null;
    let claims;
    try {
      claims = jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
      throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.');
    }
    const user = await db.User.findById(claims.sub, 'email name role').lean();
    if (!user) throw new HttpError(401, 'bad_token', 'Your session has expired. Log in again.');
    return user;
  }

  const requireUser = async (req, _res, next) => {
    req.user = await userFrom(req);
    if (!req.user) throw new HttpError(401, 'login_required', 'Log in to do that.');
    next();
  };
  const requireAdmin = async (req, _res, next) => {
    req.user = await userFrom(req);
    if (!req.user) throw new HttpError(401, 'login_required', 'Log in to do that.');
    if (req.user.role !== 'admin') throw new HttpError(403, 'admin_only', 'Only an admin can do that.');
    next();
  };

  if (config.adminEmail && config.adminPassword) {
    const created = await insertUser({ email: config.adminEmail, password: config.adminPassword, name: 'Match admin', role: 'admin' });
    if (!created) {
      await db.User.updateOne({ email: config.adminEmail }, { $set: { role: 'admin', passwordHash: await hashPassword(config.adminPassword) } });
    }
  }
  return { signup, login, userFrom, requireUser, requireAdmin, publicUser };
}
