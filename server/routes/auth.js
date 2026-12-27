import { Router } from 'express';

export function authRoutes({ auth }) {
  const router = Router();
  router.post('/signup', async (req, res) => res.status(201).json(await auth.signup(req.body)));
  router.post('/login', async (req, res) => res.json(await auth.login(req.body, req.ip)));
  router.get('/me', auth.requireUser, (req, res) => res.json({ user: auth.publicUser(req.user) }));
  return router;
}
