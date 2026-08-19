import { Router } from 'express';
import { db } from '../db.js';

export const homeRouter = Router();

function requireAuth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) {
    return res.status(401).json({ error: 'no session' });
  }
  const session = db
    .prepare('SELECT s.user_id, s.expires_at FROM sessions s WHERE s.token = ?')
    .get(token);
  if (!session || new Date(session.expires_at) < new Date()) {
    return res.status(401).json({ error: 'session expired' });
  }
  req.userId = session.user_id;
  next();
}

homeRouter.use(requireAuth);

homeRouter.get('/', (req, res) => {
  const items = db.prepare(
    `SELECT i.id, i.item_id, i.name, i.description, i.part_number, i.kind,
            r.id AS revision_id, r.revision, r.status, r.owner, r.date_modified
     FROM items i
     JOIN item_revisions r ON r.id = (SELECT id FROM item_revisions WHERE item_id = i.id ORDER BY revision DESC LIMIT 1)
     ORDER BY i.item_id`
  ).all();

  const favorites = db.prepare(
    `SELECT i.id, i.item_id, i.name, i.description, i.part_number, i.kind,
            r.id AS revision_id, r.revision, r.status, r.owner, r.date_modified, f.position
     FROM favorites f
     JOIN item_revisions r ON r.id = f.item_revision_id
     JOIN items i ON i.id = r.item_id
     ORDER BY f.position`
  ).all();

  const tasks = db.prepare(
    'SELECT id, name, description, status, owner, due_date FROM tasks ORDER BY id'
  ).all();

  const discussions = db.prepare(
    `SELECT d.id, d.name, d.body, i.item_id, i.name AS item_name, r.revision
     FROM discussions d
     LEFT JOIN item_revisions r ON r.id = d.item_revision_id
     LEFT JOIN items i ON i.id = r.item_id
     ORDER BY d.id`
  ).all();

  const recentItems = items
    .filter((it) => ['000971', '000970', '000746', '000811', '000745', '000321', '000778', '000775', '000868', '000814'].includes(it.item_id))
    .concat(items.filter((it) => !['000971', '000970', '000746', '000811', '000745', '000321', '000778', '000775', '000868', '000814'].includes(it.item_id)))
    .map((it, i) => ({ ...it, position: i }))
    .slice(0, 8);

  const recent = recentItems.concat(
    tasks.map((t, i) => ({
      id: t.id,
      item_id: '',
      name: t.name,
      description: t.description || '',
      part_number: '',
      kind: 'Task',
      revision_id: null,
      revision: '',
      status: t.status,
      owner: t.owner,
      date_modified: t.due_date || '8/16/2026',
      position: recentItems.length + i,
      isTask: true
    }))
  );

  res.json({
    recent,
    favorites,
    tasks,
    discussions,
    user: db.prepare('SELECT username, display_name FROM users WHERE id = ?').get(req.userId)
  });
});