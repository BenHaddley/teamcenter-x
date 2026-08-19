import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';

export const requirementsRouter = Router();
requirementsRouter.use(requireAuth);

const clean = (value) => typeof value === 'string' ? value.trim() : '';
const types = new Set(['Functional', 'Performance', 'Interface', 'Constraint', 'Design']);
const statuses = new Set(['Draft', 'Approved', 'Obsolete']);
const priorities = new Set(['Must', 'Should', 'Could']);
const verificationMethods = new Set(['Test', 'Analysis', 'Inspection', 'Demonstration']);
const verificationStatuses = new Set(['Not Verified', 'Planned', 'In Progress', 'Passed', 'Failed', 'Blocked']);
const linkTargetTypes = new Set(['Requirement', 'Item', 'Dataset', 'Change']);
const linkRelations = new Set(['Satisfies', 'Verifies', 'DerivedFrom', 'Related', 'Traces']);

function transaction(work) { db.exec('BEGIN IMMEDIATE'); try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; } }
const requirement = (id) => db.prepare(`SELECT r.*, o.display_name AS owner_name, p.req_id AS parent_req_id, p.title AS parent_title
  FROM requirements r LEFT JOIN users o ON o.id = r.owner_id LEFT JOIN requirements p ON p.id = r.parent_id
  WHERE r.id = ? OR r.req_id = ?`).get(id, id);
const children = (id) => db.prepare('SELECT id, req_id, title, status, priority FROM requirements WHERE parent_id = ? ORDER BY req_id').all(id);
const verifications = (id) => db.prepare(`SELECT v.*, u.display_name AS verified_by_name, d.name AS evidence_name
  FROM verification_records v LEFT JOIN users u ON u.id = v.verified_by LEFT JOIN datasets d ON d.id = v.evidence_dataset_id
  WHERE v.requirement_id = ? ORDER BY v.id DESC`).all(id);

function resolveLinkTarget(targetType, body) {
  if (targetType === 'Requirement') { const target = requirement(clean(body.targetReqId)); return target ? target.id : null; }
  if (targetType === 'Item') { const rev = db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = ? AND r.revision = ?`).get(clean(body.itemId), clean(body.revision)); return rev ? rev.id : null; }
  if (targetType === 'Dataset') { const dataset = db.prepare('SELECT id FROM datasets WHERE id = ?').get(Number(body.datasetId)); return dataset ? dataset.id : null; }
  if (targetType === 'Change') { const change = db.prepare('SELECT id FROM changes WHERE id = ? OR change_id = ?').get(body.changeId, body.changeId); return change ? change.id : null; }
  return null;
}
function describeTarget(type, id) {
  if (type === 'Requirement') return db.prepare('SELECT req_id AS label, title AS detail FROM requirements WHERE id = ?').get(id);
  if (type === 'Item') return db.prepare(`SELECT i.item_id AS label, i.name || ' / ' || r.revision AS detail FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE r.id = ?`).get(id);
  if (type === 'Dataset') return db.prepare('SELECT name AS label, kind AS detail FROM datasets WHERE id = ?').get(id);
  if (type === 'Change') return db.prepare('SELECT change_id AS label, title AS detail FROM changes WHERE id = ?').get(id);
  return null;
}
function outgoingLinks(id) {
  return db.prepare('SELECT * FROM requirement_links WHERE requirement_id = ? ORDER BY id').all(id)
    .map((link) => ({ ...link, target: describeTarget(link.target_type, link.target_id) }));
}
function incomingLinks(id) {
  return db.prepare(`SELECT rl.*, r.req_id AS from_req_id, r.title AS from_title
    FROM requirement_links rl JOIN requirements r ON r.id = rl.requirement_id
    WHERE rl.target_type = 'Requirement' AND rl.target_id = ? ORDER BY rl.id`).all(id);
}
function wouldCycle(reqId, candidateParentId) {
  let current = candidateParentId;
  const seen = new Set();
  while (current) {
    if (current === reqId) return true;
    if (seen.has(current)) return true;
    seen.add(current);
    const row = db.prepare('SELECT parent_id FROM requirements WHERE id = ?').get(current);
    current = row?.parent_id ?? null;
  }
  return false;
}
function nextId(prefix, table, column, pad = 5) {
  const rows = db.prepare(`SELECT ${column} AS code FROM ${table} WHERE ${column} LIKE ?`).all(`${prefix}-%`);
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.code.split('-')[1], 10) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(pad, '0')}`;
}

requirementsRouter.get('/coverage', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS n FROM requirements WHERE archived_at IS NULL').get().n;
  const passed = db.prepare(`SELECT COUNT(DISTINCT requirement_id) AS n FROM verification_records WHERE status = 'Passed'`).get().n;
  const failed = db.prepare(`SELECT DISTINCT requirement_id FROM verification_records WHERE status = 'Failed'`).all().map((r) => r.requirement_id);
  const unverified = db.prepare(`SELECT id, req_id, title FROM requirements WHERE archived_at IS NULL
    AND id NOT IN (SELECT DISTINCT requirement_id FROM verification_records WHERE status != 'Not Verified')`).all();
  const failedDetail = db.prepare(`SELECT id, req_id, title FROM requirements WHERE id IN (${failed.map(() => '?').join(',') || 'NULL'})`).all(...failed);
  res.json({ coverage: { total, passed, failed: failed.length, unverified: unverified.length, coveragePercent: total ? Math.round((passed / total) * 1000) / 10 : 0 }, unverified, failedRequirements: failedDetail });
});

requirementsRouter.get('/', (req, res) => {
  const q = clean(req.query.q); const status = clean(req.query.status); const type = clean(req.query.type); const priority = clean(req.query.priority);
  const clauses = ['archived_at IS NULL']; const params = [];
  if (q) { clauses.push('(req_id LIKE ? OR title LIKE ? OR description LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (status) { clauses.push('status = ?'); params.push(status); }
  if (type) { clauses.push('type = ?'); params.push(type); }
  if (priority) { clauses.push('priority = ?'); params.push(priority); }
  const rows = db.prepare(`SELECT r.*, o.display_name AS owner_name, (SELECT COUNT(*) FROM requirements c WHERE c.parent_id = r.id) AS child_count
    FROM requirements r LEFT JOIN users o ON o.id = r.owner_id WHERE ${clauses.join(' AND ')} ORDER BY r.req_id`).all(...params);
  res.json({ requirements: rows, total: rows.length });
});

requirementsRouter.post('/', requireRole('Designer'), (req, res) => {
  const title = clean(req.body?.title); const type = clean(req.body?.type) || 'Functional'; const priority = clean(req.body?.priority) || 'Should';
  const status = clean(req.body?.status) || 'Draft'; const revision = clean(req.body?.revision) || 'A';
  if (!title) return res.status(400).json({ error: 'title is required' });
  if (!types.has(type)) return res.status(400).json({ error: 'invalid requirement type' });
  if (!priorities.has(priority)) return res.status(400).json({ error: 'invalid priority' });
  if (!statuses.has(status)) return res.status(400).json({ error: 'invalid status' });
  let parentId = null;
  if (req.body?.parentReqId) { const parent = requirement(clean(req.body.parentReqId)); if (!parent) return res.status(404).json({ error: 'parent requirement not found' }); parentId = parent.id; }
  const reqId = nextId('REQ', 'requirements', 'req_id', 4);
  const created = db.prepare(`INSERT INTO requirements (req_id, title, description, type, status, priority, revision, parent_id, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(reqId, title, clean(req.body?.description), type, status, priority, revision, parentId, req.user.id, req.user.id);
  const record = requirement(reqId);
  audit(req.user.id, 'CREATE', 'Requirement', created.lastInsertRowid, null, record);
  res.status(201).json({ requirement: { ...record, children: [], links: [], incomingLinks: [], verifications: [] } });
});

requirementsRouter.get('/:reqId', (req, res) => {
  const record = requirement(req.params.reqId); if (!record) return res.status(404).json({ error: 'requirement not found' });
  res.json({ requirement: { ...record, children: children(record.id), links: outgoingLinks(record.id), incomingLinks: incomingLinks(record.id), verifications: verifications(record.id) },
    history: db.prepare(`SELECT a.*, u.display_name AS user_name FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'Requirement' AND a.entity_id = ? ORDER BY a.id DESC`).all(String(record.id)) });
});

requirementsRouter.patch('/:reqId', requireRole('Designer'), (req, res) => {
  const before = requirement(req.params.reqId); if (!before) return res.status(404).json({ error: 'requirement not found' });
  if (hasObjectAccess(req.user, 'Requirement', before.id, 'Modify') === false) return res.status(403).json({ error: 'insufficient permission (Requirement Modify)' });
  if (before.status === 'Obsolete') return res.status(409).json({ error: 'obsolete requirements cannot be edited' });
  const title = clean(req.body?.title) || before.title; const type = clean(req.body?.type) || before.type;
  const priority = clean(req.body?.priority) || before.priority; const status = clean(req.body?.status) || before.status;
  if (!types.has(type)) return res.status(400).json({ error: 'invalid requirement type' });
  if (!priorities.has(priority)) return res.status(400).json({ error: 'invalid priority' });
  if (!statuses.has(status)) return res.status(400).json({ error: 'invalid status' });
  let parentId = before.parent_id;
  if (req.body?.parentReqId !== undefined) {
    if (!req.body.parentReqId) parentId = null;
    else { const parent = requirement(clean(req.body.parentReqId)); if (!parent) return res.status(404).json({ error: 'parent requirement not found' });
      if (parent.id === before.id || wouldCycle(before.id, parent.id)) return res.status(409).json({ error: 'this would create a circular parent relationship' });
      parentId = parent.id; }
  }
  db.prepare(`UPDATE requirements SET title=?, description=?, type=?, status=?, priority=?, revision=?, parent_id=?, updated_at=datetime('now') WHERE id=?`)
    .run(title, req.body?.description === undefined ? before.description : clean(req.body.description), type, status, priority, clean(req.body?.revision) || before.revision, parentId, before.id);
  const after = requirement(before.id); audit(req.user.id, 'UPDATE', 'Requirement', before.id, before, after);
  res.json({ requirement: { ...after, children: children(after.id), links: outgoingLinks(after.id), incomingLinks: incomingLinks(after.id), verifications: verifications(after.id) } });
});

requirementsRouter.delete('/:reqId', requireRole('Designer'), (req, res) => {
  const before = requirement(req.params.reqId); if (!before) return res.status(404).json({ error: 'requirement not found' });
  if (hasObjectAccess(req.user, 'Requirement', before.id, 'Delete') === false) return res.status(403).json({ error: 'insufficient permission (Requirement Delete)' });
  if (before.archived_at) return res.status(409).json({ error: 'requirement is already archived' });
  if (children(before.id).length) return res.status(409).json({ error: 'cannot archive a requirement with child requirements' });
  db.prepare("UPDATE requirements SET archived_at = datetime('now'), status = 'Obsolete' WHERE id = ?").run(before.id);
  audit(req.user.id, 'ARCHIVE', 'Requirement', before.id, before, requirement(before.id));
  res.status(204).end();
});

requirementsRouter.post('/:reqId/links', requireRole('Designer'), (req, res) => {
  const record = requirement(req.params.reqId); if (!record) return res.status(404).json({ error: 'requirement not found' });
  const targetType = clean(req.body?.targetType); const relation = clean(req.body?.relation) || 'Related';
  if (!linkTargetTypes.has(targetType)) return res.status(400).json({ error: 'targetType must be Requirement, Item, Dataset, or Change' });
  if (!linkRelations.has(relation)) return res.status(400).json({ error: 'invalid relation' });
  const targetId = resolveLinkTarget(targetType, req.body || {});
  if (!targetId) return res.status(404).json({ error: 'link target not found' });
  if (targetType === 'Requirement' && targetId === record.id) return res.status(400).json({ error: 'a requirement cannot link to itself' });
  try {
    const result = db.prepare('INSERT INTO requirement_links (requirement_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(record.id, targetType, targetId, relation, req.user.id);
    audit(req.user.id, 'LINK', 'Requirement', record.id, null, { linkId: Number(result.lastInsertRowid), targetType, targetId, relation });
    res.status(201).json({ links: outgoingLinks(record.id) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'this link already exists' }); throw error; }
});

requirementsRouter.delete('/:reqId/links/:linkId', requireRole('Designer'), (req, res) => {
  const record = requirement(req.params.reqId); if (!record) return res.status(404).json({ error: 'requirement not found' });
  const link = db.prepare('SELECT * FROM requirement_links WHERE id = ? AND requirement_id = ?').get(req.params.linkId, record.id);
  if (!link) return res.status(404).json({ error: 'link not found' });
  db.prepare('DELETE FROM requirement_links WHERE id = ?').run(link.id);
  audit(req.user.id, 'UNLINK', 'Requirement', record.id, link, null);
  res.status(204).end();
});

requirementsRouter.post('/:reqId/verifications', requireRole('Designer'), (req, res) => {
  const record = requirement(req.params.reqId); if (!record) return res.status(404).json({ error: 'requirement not found' });
  const method = clean(req.body?.method) || 'Test'; const status = clean(req.body?.status) || 'Not Verified';
  if (!verificationMethods.has(method)) return res.status(400).json({ error: 'invalid verification method' });
  if (!verificationStatuses.has(status)) return res.status(400).json({ error: 'invalid verification status' });
  const isDecided = ['Passed', 'Failed'].includes(status);
  const result = db.prepare(`INSERT INTO verification_records (requirement_id, method, status, notes, evidence_dataset_id, verified_by, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(record.id, method, status, clean(req.body?.notes), req.body?.datasetId ? Number(req.body.datasetId) : null, isDecided ? req.user.id : null, isDecided ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null);
  audit(req.user.id, 'VERIFY', 'Requirement', record.id, null, { verificationId: Number(result.lastInsertRowid), method, status });
  res.status(201).json({ verifications: verifications(record.id) });
});

requirementsRouter.patch('/verifications/:verificationId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM verification_records WHERE id = ?').get(req.params.verificationId);
  if (!before) return res.status(404).json({ error: 'verification record not found' });
  const status = clean(req.body?.status) || before.status;
  if (!verificationStatuses.has(status)) return res.status(400).json({ error: 'invalid verification status' });
  const isDecided = ['Passed', 'Failed'].includes(status);
  db.prepare(`UPDATE verification_records SET status=?, notes=?, evidence_dataset_id=?, verified_by=?, verified_at=?, updated_at=datetime('now') WHERE id=?`)
    .run(status, req.body?.notes === undefined ? before.notes : clean(req.body.notes), req.body?.datasetId !== undefined ? (req.body.datasetId ? Number(req.body.datasetId) : null) : before.evidence_dataset_id,
      isDecided ? req.user.id : before.verified_by, isDecided ? new Date().toISOString().slice(0, 19).replace('T', ' ') : before.verified_at, before.id);
  const after = db.prepare('SELECT * FROM verification_records WHERE id = ?').get(before.id);
  audit(req.user.id, 'UPDATE', 'VerificationRecord', before.id, before, after);
  res.json({ verifications: verifications(before.requirement_id) });
});

requirementsRouter.get('/baselines/all', (req, res) => {
  res.json({ baselines: db.prepare(`SELECT b.*, u.display_name AS created_by_name, (SELECT COUNT(*) FROM requirement_baseline_items i WHERE i.baseline_id = b.id) AS item_count
    FROM requirement_baselines b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.id DESC`).all() });
});

requirementsRouter.post('/baselines', requireRole('Manager'), (req, res) => {
  const name = clean(req.body?.name); if (!name) return res.status(400).json({ error: 'name is required' });
  const requirementIds = Array.isArray(req.body?.requirementIds) && req.body.requirementIds.length
    ? req.body.requirementIds
    : db.prepare('SELECT id FROM requirements WHERE archived_at IS NULL').all().map((r) => r.id);
  const baselineId = nextId('BL', 'requirement_baselines', 'baseline_id');
  const result = transaction(() => {
    const created = db.prepare('INSERT INTO requirement_baselines (baseline_id, name, description, created_by) VALUES (?, ?, ?, ?)')
      .run(baselineId, name, clean(req.body?.description), req.user.id);
    const id = Number(created.lastInsertRowid);
    const insertItem = db.prepare(`INSERT INTO requirement_baseline_items (baseline_id, requirement_id, req_id, title, description, type, status, priority, revision)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const reqId of requirementIds) {
      const r = db.prepare('SELECT * FROM requirements WHERE id = ?').get(reqId); if (!r) continue;
      insertItem.run(id, r.id, r.req_id, r.title, r.description, r.type, r.status, r.priority, r.revision);
    }
    return id;
  });
  const baseline = db.prepare('SELECT * FROM requirement_baselines WHERE id = ?').get(result);
  audit(req.user.id, 'CREATE', 'RequirementBaseline', result, null, baseline);
  res.status(201).json({ baseline: { ...baseline, items: db.prepare('SELECT * FROM requirement_baseline_items WHERE baseline_id = ?').all(result) } });
});

requirementsRouter.get('/baselines/:baselineId', (req, res) => {
  const baseline = db.prepare('SELECT * FROM requirement_baselines WHERE id = ? OR baseline_id = ?').get(req.params.baselineId, req.params.baselineId);
  if (!baseline) return res.status(404).json({ error: 'baseline not found' });
  res.json({ baseline: { ...baseline, items: db.prepare('SELECT * FROM requirement_baseline_items WHERE baseline_id = ? ORDER BY req_id').all(baseline.id) } });
});

requirementsRouter.get('/baselines/:baselineId/compare', (req, res) => {
  const baseline = db.prepare('SELECT * FROM requirement_baselines WHERE id = ? OR baseline_id = ?').get(req.params.baselineId, req.params.baselineId);
  if (!baseline) return res.status(404).json({ error: 'baseline not found' });
  const baselineItems = db.prepare('SELECT * FROM requirement_baseline_items WHERE baseline_id = ?').all(baseline.id);
  const baselineByReqId = new Map(baselineItems.map((i) => [i.req_id, i]));
  const current = db.prepare('SELECT * FROM requirements').all();
  const currentByReqId = new Map(current.map((r) => [r.req_id, r]));
  const fields = ['title', 'description', 'type', 'status', 'priority', 'revision'];
  const added = [], removed = [], modified = [], unchanged = [];
  for (const item of baselineItems) {
    const now = currentByReqId.get(item.req_id);
    if (!now) { removed.push({ req_id: item.req_id, title: item.title }); continue; }
    const changedFields = fields.filter((f) => String(item[f]) !== String(now[f]));
    if (changedFields.length) modified.push({ req_id: item.req_id, title: now.title, changedFields, before: item, after: now });
    else unchanged.push({ req_id: item.req_id, title: item.title });
  }
  for (const r of current) if (!baselineByReqId.has(r.req_id)) added.push({ req_id: r.req_id, title: r.title });
  res.json({ baseline: { id: baseline.id, baseline_id: baseline.baseline_id, name: baseline.name }, comparison: { added, removed, modified, unchanged } });
});
