import { Router } from 'express';
import { db } from '../db.js';

export const itemsRouter = Router();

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

itemsRouter.use(requireAuth);

itemsRouter.get('/', (req, res) => {
  const rows = db.prepare(
    `SELECT i.id, i.item_id, i.name, i.description, i.part_number, i.kind,
            r.id AS revision_id, r.revision, r.status, r.owner
     FROM items i
     JOIN item_revisions r ON r.item_id = i.id
     WHERE r.id = (SELECT id FROM item_revisions WHERE item_id = i.id ORDER BY revision DESC LIMIT 1)
     ORDER BY i.item_id`
  ).all();
  res.json({ items: rows });
});

itemsRouter.get('/:itemId', (req, res) => {
  const item = db.prepare(
    `SELECT i.id, i.item_id, i.name, i.description, i.part_number, i.kind
     FROM items i WHERE i.item_id = ?`
  ).get(req.params.itemId);
  if (!item) {
    return res.status(404).json({ error: 'item not found' });
  }

  const revisions = db.prepare(
    `SELECT id, revision, status, release_status, owner, part_category, class_name,
            cost, hardness, make_or_buy, material, date_created, date_modified
     FROM item_revisions WHERE item_id = ? ORDER BY revision`
  ).all(item.id);

  const datasets = db.prepare(
    `SELECT d.id, d.name, d.named_reference, d.kind, d.item_revision_id
     FROM datasets d WHERE d.item_revision_id IN
       (SELECT id FROM item_revisions WHERE item_id = ?)`
  ).all(item.id);

  const bom = db.prepare(
    `SELECT bl.quantity, bl.find_number, c.item_id, c.name, r.revision
     FROM bom_lines bl
     JOIN item_revisions pr ON pr.id = bl.parent_revision_id
     JOIN item_revisions r ON r.id = bl.child_revision_id
     JOIN items c ON c.id = r.item_id
     WHERE pr.item_id = ?`
  ).all(item.id);

  res.json({ item, revisions, datasets, bom });
});