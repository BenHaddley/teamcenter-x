import { db } from './db.js';

export function requireAuth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'authentication required' });
  const user = db.prepare(`SELECT u.id, u.username, u.display_name, u.group_name, u.role, u.active, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
  if (!user || new Date(user.expires_at) < new Date()) {
    if (user) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return res.status(401).json({ error: 'session expired' });
  }
  if (!user.active) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return res.status(403).json({ error: 'this account has been deactivated' });
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

export const roleRank = { Viewer: 0, Designer: 1, Engineer: 1, Manager: 2, Administrator: 3 };
export function requireRole(minimum) {
  return (req, res, next) => {
    if ((roleRank[req.user?.role] ?? -1) < roleRank[minimum]) return res.status(403).json({ error: 'insufficient permission' });
    next();
  };
}
