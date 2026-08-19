import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';
import { resolveTarget, outgoingLinks } from '../links.js';

export const fmeaRouter = Router();
fmeaRouter.use(requireAuth);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const linkTargetTypes = new Set(['Item', 'Requirement', 'Change', 'Quality', 'Project']);

function ratingOrError(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10) return { error: `${label} must be an integer from 1 to 10` };
  return { value: n };
}

const analysis = (id) => db.prepare(`SELECT f.*, o.display_name AS owner_name, p.project_id AS project_code, p.name AS project_name
  FROM fmea_analyses f LEFT JOIN users o ON o.id = f.owner_id LEFT JOIN projects p ON p.id = f.project_id WHERE f.id = ? OR f.fmea_id = ?`).get(id, id);
const entryActions = (entryId) => db.prepare(`SELECT a.*, u.display_name AS owner_name FROM fmea_actions a LEFT JOIN users u ON u.id = a.owner_id WHERE a.entry_id = ? ORDER BY a.id`).all(entryId);
const entries = (fmeaId) => db.prepare('SELECT * FROM fmea_entries WHERE fmea_id = ? ORDER BY rpn DESC, id').all(fmeaId).map((e) => ({ ...e, actions: entryActions(e.id) }));
function nextId(prefix) {
  const rows = db.prepare('SELECT fmea_id AS code FROM fmea_analyses WHERE fmea_id LIKE ?').all(`${prefix}-%`);
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.code.split('-')[1], 10) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
}
function detail(a) {
  return { ...a, entries: entries(a.id), links: outgoingLinks('FMEA', a.id),
    history: db.prepare(`SELECT a.*, u.display_name AS user_name FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'FMEA' AND a.entity_id = ? ORDER BY a.id DESC`).all(String(a.id)) };
}

fmeaRouter.get('/', (req, res) => {
  const status = clean(req.query.status); const q = clean(req.query.q);
  const clauses = []; const params = [];
  if (status) { clauses.push('f.status = ?'); params.push(status); }
  if (q) { clauses.push('(f.fmea_id LIKE ? OR f.title LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT f.*, o.display_name AS owner_name,
      (SELECT COUNT(*) FROM fmea_entries e WHERE e.fmea_id = f.id) AS entry_count,
      (SELECT MAX(COALESCE(revised_rpn, rpn)) FROM fmea_entries e WHERE e.fmea_id = f.id) AS max_rpn
    FROM fmea_analyses f LEFT JOIN users o ON o.id = f.owner_id ${where} ORDER BY f.id DESC`).all(...params);
  res.json({ analyses: rows, total: rows.length });
});

fmeaRouter.post('/', requireRole('Designer'), (req, res) => {
  const title = clean(req.body?.title); if (!title) return res.status(400).json({ error: 'title is required' });
  const fmeaId = nextId('FMEA');
  const created = db.prepare(`INSERT INTO fmea_analyses (fmea_id, title, description, project_id, owner_id, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(fmeaId, title, clean(req.body?.description), Number(req.body?.projectId) || null, req.user.id, req.user.id);
  const a = analysis(fmeaId); audit(req.user.id, 'CREATE', 'FMEA', created.lastInsertRowid, null, a);
  res.status(201).json({ analysis: detail(a) });
});

fmeaRouter.get('/:fmeaId', (req, res) => {
  const a = analysis(req.params.fmeaId); if (!a) return res.status(404).json({ error: 'FMEA not found' });
  res.json({ analysis: detail(a) });
});

fmeaRouter.patch('/:fmeaId', requireRole('Designer'), (req, res) => {
  const before = analysis(req.params.fmeaId); if (!before) return res.status(404).json({ error: 'FMEA not found' });
  if (hasObjectAccess(req.user, 'FMEA', before.id, 'Modify') === false) return res.status(403).json({ error: 'insufficient permission (FMEA Modify)' });
  const title = clean(req.body?.title) || before.title; const status = clean(req.body?.status) || before.status;
  if (!['Draft', 'Active', 'Closed'].includes(status)) return res.status(400).json({ error: 'invalid status' });
  db.prepare(`UPDATE fmea_analyses SET title=?, description=?, status=?, updated_at=datetime('now') WHERE id=?`)
    .run(title, req.body?.description === undefined ? before.description : clean(req.body.description), status, before.id);
  const after = analysis(before.id); audit(req.user.id, 'UPDATE', 'FMEA', before.id, before, after);
  res.json({ analysis: detail(after) });
});

fmeaRouter.post('/:fmeaId/entries', requireRole('Designer'), (req, res) => {
  const a = analysis(req.params.fmeaId); if (!a) return res.status(404).json({ error: 'FMEA not found' });
  const itemFunction = clean(req.body?.itemFunction); const failureMode = clean(req.body?.failureMode);
  if (!itemFunction) return res.status(400).json({ error: 'itemFunction is required' });
  if (!failureMode) return res.status(400).json({ error: 'failureMode is required' });
  const severity = ratingOrError(req.body?.severity, 'severity'); if (severity.error) return res.status(400).json({ error: severity.error });
  const occurrence = ratingOrError(req.body?.occurrence, 'occurrence'); if (occurrence.error) return res.status(400).json({ error: occurrence.error });
  const detection = ratingOrError(req.body?.detection, 'detection'); if (detection.error) return res.status(400).json({ error: detection.error });
  const rpn = severity.value * occurrence.value * detection.value;
  const created = db.prepare(`INSERT INTO fmea_entries (fmea_id, item_function, failure_mode, failure_effect, failure_cause, current_controls, severity, occurrence, detection, rpn)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.id, itemFunction, failureMode, clean(req.body?.failureEffect), clean(req.body?.failureCause), clean(req.body?.currentControls),
    severity.value, occurrence.value, detection.value, rpn);
  audit(req.user.id, 'ADD_ENTRY', 'FMEA', a.id, null, { entryId: Number(created.lastInsertRowid), failureMode, severity: severity.value, occurrence: occurrence.value, detection: detection.value, rpn });
  res.status(201).json({ entries: entries(a.id) });
});

fmeaRouter.patch('/entries/:entryId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM fmea_entries WHERE id = ?').get(req.params.entryId);
  if (!before) return res.status(404).json({ error: 'FMEA entry not found' });
  const fields = {};
  for (const key of ['itemFunction', 'failureMode', 'failureEffect', 'failureCause', 'currentControls']) {
    if (req.body?.[key] !== undefined) fields[key] = clean(req.body[key]);
  }
  let severity = before.severity, occurrence = before.occurrence, detection = before.detection;
  for (const [key, label, current] of [['severity', 'severity', severity], ['occurrence', 'occurrence', occurrence], ['detection', 'detection', detection]]) {
    if (req.body?.[key] !== undefined) { const r = ratingOrError(req.body[key], label); if (r.error) return res.status(400).json({ error: r.error });
      if (key === 'severity') severity = r.value; if (key === 'occurrence') occurrence = r.value; if (key === 'detection') detection = r.value; }
  }
  const rpn = severity * occurrence * detection;
  let revisedSeverity = before.revised_severity, revisedOccurrence = before.revised_occurrence, revisedDetection = before.revised_detection;
  let revisedTouched = false;
  for (const key of ['revisedSeverity', 'revisedOccurrence', 'revisedDetection']) {
    if (req.body?.[key] !== undefined) {
      revisedTouched = true;
      if (req.body[key] === null || req.body[key] === '') { if (key === 'revisedSeverity') revisedSeverity = null; if (key === 'revisedOccurrence') revisedOccurrence = null; if (key === 'revisedDetection') revisedDetection = null; continue; }
      const r = ratingOrError(req.body[key], key); if (r.error) return res.status(400).json({ error: r.error });
      if (key === 'revisedSeverity') revisedSeverity = r.value; if (key === 'revisedOccurrence') revisedOccurrence = r.value; if (key === 'revisedDetection') revisedDetection = r.value;
    }
  }
  const revisedRpn = (revisedSeverity && revisedOccurrence && revisedDetection) ? revisedSeverity * revisedOccurrence * revisedDetection : null;
  db.prepare(`UPDATE fmea_entries SET item_function=?, failure_mode=?, failure_effect=?, failure_cause=?, current_controls=?, severity=?, occurrence=?, detection=?, rpn=?,
    revised_severity=?, revised_occurrence=?, revised_detection=?, revised_rpn=?, updated_at=datetime('now') WHERE id=?`)
    .run(fields.itemFunction ?? before.item_function, fields.failureMode ?? before.failure_mode, fields.failureEffect ?? before.failure_effect, fields.failureCause ?? before.failure_cause,
      fields.currentControls ?? before.current_controls, severity, occurrence, detection, rpn, revisedSeverity, revisedOccurrence, revisedDetection, revisedRpn, before.id);
  const after = db.prepare('SELECT * FROM fmea_entries WHERE id = ?').get(before.id);
  audit(req.user.id, revisedTouched ? 'REVISE_RATING' : 'UPDATE_ENTRY', 'FMEA', before.fmea_id, { rpn: before.rpn, revised_rpn: before.revised_rpn }, { rpn: after.rpn, revised_rpn: after.revised_rpn });
  res.json({ entries: entries(before.fmea_id) });
});

fmeaRouter.delete('/entries/:entryId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM fmea_entries WHERE id = ?').get(req.params.entryId);
  if (!before) return res.status(404).json({ error: 'FMEA entry not found' });
  db.prepare('DELETE FROM fmea_entries WHERE id = ?').run(before.id);
  audit(req.user.id, 'REMOVE_ENTRY', 'FMEA', before.fmea_id, before, null);
  res.status(204).end();
});

fmeaRouter.post('/entries/:entryId/actions', requireRole('Designer'), (req, res) => {
  const entry = db.prepare('SELECT * FROM fmea_entries WHERE id = ?').get(req.params.entryId);
  if (!entry) return res.status(404).json({ error: 'FMEA entry not found' });
  const action = clean(req.body?.action); if (!action) return res.status(400).json({ error: 'action is required' });
  const created = db.prepare(`INSERT INTO fmea_actions (entry_id, action, owner_id, due_date, created_by) VALUES (?, ?, ?, ?, ?)`)
    .run(entry.id, action, Number(req.body?.ownerId) || req.user.id, clean(req.body?.dueDate) || null, req.user.id);
  audit(req.user.id, 'ADD_ACTION', 'FMEA', entry.fmea_id, null, { entryId: entry.id, actionId: Number(created.lastInsertRowid), action });
  res.status(201).json({ actions: entryActions(entry.id) });
});

fmeaRouter.patch('/actions/:actionId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM fmea_actions WHERE id = ?').get(req.params.actionId);
  if (!before) return res.status(404).json({ error: 'FMEA action not found' });
  const status = clean(req.body?.status) || before.status;
  if (!['Open', 'In Progress', 'Done'].includes(status)) return res.status(400).json({ error: 'status must be Open, In Progress, or Done' });
  db.prepare('UPDATE fmea_actions SET action=?, status=?, due_date=?, completed_at=? WHERE id=?')
    .run(req.body?.action === undefined ? before.action : clean(req.body.action), status, req.body?.dueDate === undefined ? before.due_date : (clean(req.body.dueDate) || null),
      status === 'Done' ? (before.completed_at || new Date().toISOString().slice(0, 19).replace('T', ' ')) : null, before.id);
  const entry = db.prepare('SELECT fmea_id FROM fmea_entries WHERE id = ?').get(before.entry_id);
  audit(req.user.id, 'UPDATE_ACTION', 'FMEA', entry?.fmea_id, before, db.prepare('SELECT * FROM fmea_actions WHERE id = ?').get(before.id));
  res.json({ actions: entryActions(before.entry_id) });
});

fmeaRouter.post('/:fmeaId/links', requireRole('Designer'), (req, res) => {
  const a = analysis(req.params.fmeaId); if (!a) return res.status(404).json({ error: 'FMEA not found' });
  const targetType = clean(req.body?.targetType); const relation = clean(req.body?.relation) || 'Related';
  if (!linkTargetTypes.has(targetType)) return res.status(400).json({ error: 'targetType must be Item, Requirement, Change, Quality, or Project' });
  const targetId = resolveTarget(targetType, req.body || {});
  if (!targetId) return res.status(404).json({ error: 'link target not found' });
  try {
    const created = db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run('FMEA', a.id, targetType, targetId, relation, req.user.id);
    audit(req.user.id, 'LINK', 'FMEA', a.id, null, { linkId: Number(created.lastInsertRowid), targetType, targetId, relation });
    res.status(201).json({ links: outgoingLinks('FMEA', a.id) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'this link already exists' }); throw error; }
});

fmeaRouter.delete('/:fmeaId/links/:linkId', requireRole('Designer'), (req, res) => {
  const a = analysis(req.params.fmeaId); if (!a) return res.status(404).json({ error: 'FMEA not found' });
  const link = db.prepare("SELECT * FROM object_links WHERE id = ? AND source_type = 'FMEA' AND source_id = ?").get(req.params.linkId, a.id);
  if (!link) return res.status(404).json({ error: 'link not found' });
  db.prepare('DELETE FROM object_links WHERE id = ?').run(link.id);
  audit(req.user.id, 'UNLINK', 'FMEA', a.id, link, null);
  res.status(204).end();
});

fmeaRouter.get('/entries/high-risk', (req, res) => {
  const threshold = Number(req.query.threshold) || 100;
  const rows = db.prepare(`SELECT e.*, f.fmea_id, f.title AS fmea_title FROM fmea_entries e JOIN fmea_analyses f ON f.id = e.fmea_id
    WHERE COALESCE(e.revised_rpn, e.rpn) >= ? ORDER BY COALESCE(e.revised_rpn, e.rpn) DESC`).all(threshold);
  res.json({ entries: rows, threshold });
});
