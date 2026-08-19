import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';
import { resolveTarget, outgoingLinks, incomingLinks } from '../links.js';

export const qualityRouter = Router();
qualityRouter.use(requireAuth);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const types = new Set(['Issue', 'Defect', 'Nonconformance']);
const severities = new Set(['Low', 'Medium', 'High', 'Critical']);
const priorities = new Set(['Low', 'Medium', 'High']);
const statuses = ['Open', 'Investigation', 'Containment', 'Corrective Action', 'Verification', 'Closed'];
const permitted = { Open: ['Investigation'], Investigation: ['Containment', 'Open'], Containment: ['Corrective Action', 'Investigation'],
  'Corrective Action': ['Verification', 'Containment'], Verification: ['Closed', 'Corrective Action'], Closed: [] };
const linkTargetTypes = new Set(['Item', 'Requirement', 'Change', 'Dataset', 'Supplier', 'SupplierPart']);
const nonClosedChangeStatuses = new Set(['Draft', 'Open', 'In Review', 'Rejected']);

const record = (id) => db.prepare(`SELECT q.*, o.display_name AS owner_name, c.display_name AS created_by_name
  FROM quality_records q LEFT JOIN users o ON o.id = q.owner_id LEFT JOIN users c ON c.id = q.created_by WHERE q.id = ? OR q.quality_id = ?`).get(id, id);
const actions = (id) => db.prepare(`SELECT a.*, u.display_name AS owner_name FROM quality_actions a LEFT JOIN users u ON u.id = a.owner_id WHERE a.quality_id = ? ORDER BY a.id`).all(id);
function nextId(prefix) {
  const rows = db.prepare('SELECT quality_id AS code FROM quality_records WHERE quality_id LIKE ?').all(`${prefix}-%`);
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.code.split('-')[1], 10) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
}
function detail(rec) {
  return { ...rec, links: outgoingLinks('Quality', rec.id), incomingLinks: incomingLinks('Quality', rec.id), actions: actions(rec.id),
    history: db.prepare(`SELECT a.*, u.display_name AS user_name FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'Quality' AND a.entity_id = ? ORDER BY a.id DESC`).all(String(rec.id)) };
}

qualityRouter.get('/', (req, res) => {
  const status = clean(req.query.status); const type = clean(req.query.type); const severity = clean(req.query.severity); const q = clean(req.query.q);
  const clauses = []; const params = [];
  if (status) { clauses.push('status = ?'); params.push(status); }
  if (type) { clauses.push('type = ?'); params.push(type); }
  if (severity) { clauses.push('severity = ?'); params.push(severity); }
  if (q) { clauses.push('(quality_id LIKE ? OR title LIKE ? OR description LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT q.*, o.display_name AS owner_name FROM quality_records q LEFT JOIN users o ON o.id = q.owner_id ${where} ORDER BY q.id DESC`).all(...params);
  res.json({ records: rows, total: rows.length });
});

qualityRouter.post('/', requireRole('Designer'), (req, res) => {
  const type = clean(req.body?.type) || 'Nonconformance'; const title = clean(req.body?.title);
  const severity = clean(req.body?.severity) || 'Medium'; const priority = clean(req.body?.priority) || 'Medium';
  if (!types.has(type)) return res.status(400).json({ error: 'invalid quality record type' });
  if (!title) return res.status(400).json({ error: 'title is required' });
  if (!severities.has(severity)) return res.status(400).json({ error: 'invalid severity' });
  if (!priorities.has(priority)) return res.status(400).json({ error: 'invalid priority' });
  const qualityId = nextId('QR');
  const created = db.prepare(`INSERT INTO quality_records (quality_id, type, title, description, severity, priority, project_id, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(qualityId, type, title, clean(req.body?.description), severity, priority, Number(req.body?.projectId) || null, req.user.id, req.user.id);
  const rec = record(qualityId);
  audit(req.user.id, 'CREATE', 'Quality', created.lastInsertRowid, null, rec);
  res.status(201).json({ record: detail(rec) });
});

qualityRouter.get('/:qualityId', (req, res) => {
  const rec = record(req.params.qualityId); if (!rec) return res.status(404).json({ error: 'quality record not found' });
  res.json({ record: detail(rec) });
});

qualityRouter.patch('/:qualityId', requireRole('Designer'), (req, res) => {
  const before = record(req.params.qualityId); if (!before) return res.status(404).json({ error: 'quality record not found' });
  if (hasObjectAccess(req.user, 'Quality', before.id, 'Modify') === false) return res.status(403).json({ error: 'insufficient permission (Quality Modify)' });
  if (before.status === 'Closed') return res.status(409).json({ error: 'closed quality records cannot be edited' });
  const title = clean(req.body?.title) || before.title; const severity = clean(req.body?.severity) || before.severity; const priority = clean(req.body?.priority) || before.priority;
  if (!severities.has(severity)) return res.status(400).json({ error: 'invalid severity' });
  if (!priorities.has(priority)) return res.status(400).json({ error: 'invalid priority' });
  db.prepare(`UPDATE quality_records SET title=?, description=?, severity=?, priority=?, root_cause=?, disposition=?, updated_at=datetime('now') WHERE id=?`)
    .run(title, req.body?.description === undefined ? before.description : clean(req.body.description), severity, priority,
      req.body?.rootCause === undefined ? before.root_cause : clean(req.body.rootCause), req.body?.disposition === undefined ? before.disposition : clean(req.body.disposition), before.id);
  const after = record(before.id); audit(req.user.id, 'UPDATE', 'Quality', before.id, before, after);
  res.json({ record: detail(after) });
});

qualityRouter.post('/:qualityId/status', requireRole('Designer'), (req, res) => {
  const before = record(req.params.qualityId); if (!before) return res.status(404).json({ error: 'quality record not found' });
  const status = clean(req.body?.status);
  if (!permitted[before.status]?.includes(status)) return res.status(409).json({ error: `cannot transition from ${before.status} to ${status}` });
  if (status === 'Closed') {
    if (!before.root_cause) return res.status(409).json({ error: 'root cause must be recorded before closure' });
    const openActions = actions(before.id).filter((a) => a.status !== 'Done');
    if (openActions.length) return res.status(409).json({ error: `${openActions.length} quality action(s) are not yet Done`, pending: openActions.map((a) => ({ id: a.id, actionType: a.action_type, description: a.description })) });
    const blockingChanges = outgoingLinks('Quality', before.id).filter((l) => l.target_type === 'Change' && l.relation === 'ResolvedBy')
      .map((l) => db.prepare('SELECT * FROM changes WHERE id = ?').get(l.target_id)).filter((c) => c && nonClosedChangeStatuses.has(c.status));
    if (blockingChanges.length) return res.status(409).json({ error: 'linked corrective change must be approved or further along before closure', pending: blockingChanges.map((c) => ({ changeId: c.change_id, status: c.status })) });
  }
  db.prepare(`UPDATE quality_records SET status=?, updated_at=datetime('now')${status === 'Closed' ? ', closed_at=datetime(\'now\'), closed_by=?' : ''} WHERE id=?`)
    .run(...(status === 'Closed' ? [status, req.user.id, before.id] : [status, before.id]));
  const after = record(before.id); audit(req.user.id, 'STATUS', 'Quality', before.id, { status: before.status }, { status: after.status });
  res.json({ record: detail(after) });
});

qualityRouter.post('/:qualityId/links', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.qualityId); if (!rec) return res.status(404).json({ error: 'quality record not found' });
  const targetType = clean(req.body?.targetType); const relation = clean(req.body?.relation) || 'Affects';
  if (!linkTargetTypes.has(targetType)) return res.status(400).json({ error: 'targetType must be Item, Requirement, Change, Dataset, Supplier, or SupplierPart' });
  const targetId = resolveTarget(targetType, req.body || {});
  if (!targetId) return res.status(404).json({ error: 'link target not found' });
  try {
    const created = db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run('Quality', rec.id, targetType, targetId, relation, req.user.id);
    audit(req.user.id, 'LINK', 'Quality', rec.id, null, { linkId: Number(created.lastInsertRowid), targetType, targetId, relation });
    res.status(201).json({ links: outgoingLinks('Quality', rec.id) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'this link already exists' }); throw error; }
});

qualityRouter.delete('/:qualityId/links/:linkId', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.qualityId); if (!rec) return res.status(404).json({ error: 'quality record not found' });
  const link = db.prepare("SELECT * FROM object_links WHERE id = ? AND source_type = 'Quality' AND source_id = ?").get(req.params.linkId, rec.id);
  if (!link) return res.status(404).json({ error: 'link not found' });
  db.prepare('DELETE FROM object_links WHERE id = ?').run(link.id);
  audit(req.user.id, 'UNLINK', 'Quality', rec.id, link, null);
  res.status(204).end();
});

qualityRouter.post('/:qualityId/actions', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.qualityId); if (!rec) return res.status(404).json({ error: 'quality record not found' });
  if (rec.status === 'Closed') return res.status(409).json({ error: 'closed quality records cannot receive new actions' });
  const actionType = clean(req.body?.actionType); const description = clean(req.body?.description);
  if (!['Containment', 'Corrective', 'Preventive'].includes(actionType)) return res.status(400).json({ error: 'actionType must be Containment, Corrective, or Preventive' });
  if (!description) return res.status(400).json({ error: 'description is required' });
  const created = db.prepare(`INSERT INTO quality_actions (quality_id, action_type, description, owner_id, due_date, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(rec.id, actionType, description, Number(req.body?.ownerId) || req.user.id, clean(req.body?.dueDate) || null, req.user.id);
  audit(req.user.id, 'ADD_ACTION', 'Quality', rec.id, null, { actionId: Number(created.lastInsertRowid), actionType, description });
  res.status(201).json({ actions: actions(rec.id) });
});

qualityRouter.patch('/actions/:actionId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM quality_actions WHERE id = ?').get(req.params.actionId);
  if (!before) return res.status(404).json({ error: 'quality action not found' });
  const status = clean(req.body?.status) || before.status;
  if (!['Open', 'In Progress', 'Done'].includes(status)) return res.status(400).json({ error: 'status must be Open, In Progress, or Done' });
  db.prepare(`UPDATE quality_actions SET description=?, status=?, due_date=?, completed_at=? WHERE id=?`)
    .run(req.body?.description === undefined ? before.description : clean(req.body.description), status,
      req.body?.dueDate === undefined ? before.due_date : (clean(req.body.dueDate) || null), status === 'Done' ? (before.completed_at || new Date().toISOString().slice(0, 19).replace('T', ' ')) : null, before.id);
  audit(req.user.id, 'UPDATE_ACTION', 'Quality', before.quality_id, before, db.prepare('SELECT * FROM quality_actions WHERE id = ?').get(before.id));
  res.json({ actions: actions(before.quality_id) });
});
