import { Router } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from '../db.js';
import { hashPassword } from '../password.js';

const SESSION_TTL_HOURS = 1;

export const authRouter = Router();

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    group: user.group_name,
    role: user.role
  };
}

authRouter.post('/login', (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'username and password are required' });
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const given = Buffer.from(hashPassword(password), 'hex');
  const stored = Buffer.from(user.password, 'hex');
  if (given.length !== stored.length || !timingSafeEqual(given, stored)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600_000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(token, user.id, expiresAt);

  res.json({ token, user: publicUser(user) });
});

authRouter.post('/logout', (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) {
    return res.status(401).json({ error: 'no session' });
  }

  const session = db
    .prepare(
      `SELECT s.token, s.expires_at, u.*
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!session || new Date(session.expires_at) < new Date()) {
    if (session) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return res.status(401).json({ error: 'session expired' });
  }

  res.json({ user: publicUser(session) });
});