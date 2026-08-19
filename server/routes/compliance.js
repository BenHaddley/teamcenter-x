import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';
import { resolveTarget, outgoingLinks } from '../links.js';

export const complianceRouter = Router();
complianceRouter.use(requireAuth);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const statuses = new Set(['Active', 'Draft', 'Obsolete']);
const evidenceTargetTypes = new Set(['Verification', 'Dataset', 'Item', 'Change']);

const record = (id) => db.prepare(`SELECT c.*, o.display_name AS owner_name FROM compliance_records c LEFT JOIN users o ON o.id = c.owner_id WHERE c.id = ? OR c.compliance_id = ?`).get(id, id);
function nextId(prefix) {
  const rows = db.prepare('SELECT compliance_id AS code FROM compliance_records WHERE compliance_id LIKE ?').all(`${prefix}-%`);
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.code.split('-')[1], 10) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
}
function obligationLinks(id) {
  return db.prepare("SELECT * FROM object_links WHERE source_type = 'Compliance' AND source_id = ? AND target_type = 'Requirement' AND relation = 'Obligation' ORDER BY id").all(id);
}
function obligationRequirement(reqId) {
  const requirement = db.prepare('SELECT * FROM requirements WHERE id = ?').get(reqId);
  if (!requirement) return null;
  const verifications = db.prepare('SELECT * FROM verification_records WHERE requirement_id = ?').all(reqId);
  const passed = verifications.some((v) => v.status === 'Passed');
  const failed = !passed && verifications.some((v) => v.status === 'Failed');
  const meaningfulVerification = verifications.some((v) => v.status !== 'Not Verified');
  const hasEvidence = verifications.some((v) => v.evidence_dataset_id) ||
    db.prepare("SELECT id FROM requirement_links WHERE requirement_id = ? AND target_type = 'Dataset'").get(reqId) != null;
  return { reqId: requirement.req_id, id: requirement.id, title: requirement.title, status: requirement.status,
    verificationOutcome: passed ? 'Verified' : failed ? 'Failed' : 'Unverified', hasMeaningfulVerification: meaningfulVerification, hasEvidence };
}
function coverage(id) {
  const links = obligationLinks(id);
  const requirementIds = [...new Set(links.map((l) => l.target_id))];
  const obligations = requirementIds.map(obligationRequirement).filter(Boolean);
  const verified = obligations.filter((o) => o.verificationOutcome === 'Verified').length;
  const failed = obligations.filter((o) => o.verificationOutcome === 'Failed').length;
  const unverified = obligations.filter((o) => o.verificationOutcome === 'Unverified').length;
  const missingEvidence = obligations.filter((o) => !o.hasEvidence).length;
  const total = obligations.length;
  return { total, mapped: total, verified, failed, unverified, missingEvidence, coveragePercent: total ? Math.round((verified / total) * 1000) / 10 : 0, obligations };
}
function detail(rec) {
  return { ...rec, evidence: outgoingLinks('Compliance', rec.id).filter((l) => l.relation === 'Evidence'), coverage: coverage(rec.id),
    history: db.prepare(`SELECT a.*, u.display_name AS user_name FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'Compliance' AND a.entity_id = ? ORDER BY a.id DESC`).all(String(rec.id)) };
}

complianceRouter.get('/', (req, res) => {
  const status = clean(req.query.status); const q = clean(req.query.q);
  const clauses = []; const params = [];
  if (status) { clauses.push('status = ?'); params.push(status); }
  if (q) { clauses.push('(compliance_id LIKE ? OR title LIKE ? OR authority LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT c.*, o.display_name AS owner_name FROM compliance_records c LEFT JOIN users o ON o.id = c.owner_id ${where} ORDER BY c.id DESC`).all(...params);
  res.json({ records: rows.map((r) => ({ ...r, coveragePercent: coverage(r.id).coveragePercent })), total: rows.length });
});

complianceRouter.post('/', requireRole('Designer'), (req, res) => {
  const title = clean(req.body?.title); const status = clean(req.body?.status) || 'Active';
  if (!title) return res.status(400).json({ error: 'title is required' });
  if (!statuses.has(status)) return res.status(400).json({ error: 'invalid status' });
  const complianceId = nextId('COMP');
  const created = db.prepare(`INSERT INTO compliance_records (compliance_id, title, description, authority, revision, applicability, status, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(complianceId, title, clean(req.body?.description), clean(req.body?.authority), clean(req.body?.revision), clean(req.body?.applicability), status, req.user.id, req.user.id);
  const rec = record(complianceId); audit(req.user.id, 'CREATE', 'Compliance', created.lastInsertRowid, null, rec);
  res.status(201).json({ record: detail(rec) });
});

complianceRouter.get('/:complianceId', (req, res) => {
  const rec = record(req.params.complianceId); if (!rec) return res.status(404).json({ error: 'compliance record not found' });
  res.json({ record: detail(rec) });
});

complianceRouter.patch('/:complianceId', requireRole('Designer'), (req, res) => {
  const before = record(req.params.complianceId); if (!before) return res.status(404).json({ error: 'compliance record not found' });
  if (hasObjectAccess(req.user, 'Compliance', before.id, 'Modify') === false) return res.status(403).json({ error: 'insufficient permission (Compliance Modify)' });
  const title = clean(req.body?.title) || before.title; const status = clean(req.body?.status) || before.status;
  if (!statuses.has(status)) return res.status(400).json({ error: 'invalid status' });
  db.prepare(`UPDATE compliance_records SET title=?, description=?, authority=?, revision=?, applicability=?, status=?, updated_at=datetime('now') WHERE id=?`)
    .run(title, req.body?.description === undefined ? before.description : clean(req.body.description), req.body?.authority === undefined ? before.authority : clean(req.body.authority),
      req.body?.revision === undefined ? before.revision : clean(req.body.revision), req.body?.applicability === undefined ? before.applicability : clean(req.body.applicability), status, before.id);
  const after = record(before.id); audit(req.user.id, 'UPDATE', 'Compliance', before.id, before, after);
  res.json({ record: detail(after) });
});

complianceRouter.post('/:complianceId/requirements', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.complianceId); if (!rec) return res.status(404).json({ error: 'compliance record not found' });
  const targetId = resolveTarget('Requirement', req.body || {});
  if (!targetId) return res.status(404).json({ error: 'requirement not found' });
  try {
    const created = db.prepare(`INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES ('Compliance', ?, 'Requirement', ?, 'Obligation', ?)`)
      .run(rec.id, targetId, req.user.id);
    audit(req.user.id, 'MAP_REQUIREMENT', 'Compliance', rec.id, null, { linkId: Number(created.lastInsertRowid), requirementId: targetId });
    res.status(201).json({ coverage: coverage(rec.id) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'this requirement is already mapped to this compliance record' }); throw error; }
});

complianceRouter.delete('/:complianceId/requirements/:linkId', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.complianceId); if (!rec) return res.status(404).json({ error: 'compliance record not found' });
  const link = db.prepare("SELECT * FROM object_links WHERE id = ? AND source_type = 'Compliance' AND source_id = ? AND relation = 'Obligation'").get(req.params.linkId, rec.id);
  if (!link) return res.status(404).json({ error: 'mapping not found' });
  db.prepare('DELETE FROM object_links WHERE id = ?').run(link.id);
  audit(req.user.id, 'UNMAP_REQUIREMENT', 'Compliance', rec.id, link, null);
  res.status(204).end();
});

complianceRouter.post('/:complianceId/evidence', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.complianceId); if (!rec) return res.status(404).json({ error: 'compliance record not found' });
  const targetType = clean(req.body?.targetType);
  if (!evidenceTargetTypes.has(targetType)) return res.status(400).json({ error: 'targetType must be Verification, Dataset, Item, or Change' });
  const targetId = resolveTarget(targetType, req.body || {});
  if (!targetId) return res.status(404).json({ error: 'evidence target not found' });
  try {
    const created = db.prepare(`INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES ('Compliance', ?, ?, ?, 'Evidence', ?)`)
      .run(rec.id, targetType, targetId, req.user.id);
    audit(req.user.id, 'ADD_EVIDENCE', 'Compliance', rec.id, null, { linkId: Number(created.lastInsertRowid), targetType, targetId });
    res.status(201).json({ evidence: outgoingLinks('Compliance', rec.id).filter((l) => l.relation === 'Evidence') });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'this evidence link already exists' }); throw error; }
});

complianceRouter.delete('/:complianceId/evidence/:linkId', requireRole('Designer'), (req, res) => {
  const rec = record(req.params.complianceId); if (!rec) return res.status(404).json({ error: 'compliance record not found' });
  const link = db.prepare("SELECT * FROM object_links WHERE id = ? AND source_type = 'Compliance' AND source_id = ? AND relation = 'Evidence'").get(req.params.linkId, rec.id);
  if (!link) return res.status(404).json({ error: 'evidence link not found' });
  db.prepare('DELETE FROM object_links WHERE id = ?').run(link.id);
  audit(req.user.id, 'REMOVE_EVIDENCE', 'Compliance', rec.id, link, null);
  res.status(204).end();
});

complianceRouter.get('/:complianceId/coverage', (req, res) => {
  const rec = record(req.params.complianceId); if (!rec) return res.status(404).json({ error: 'compliance record not found' });
  res.json({ coverage: coverage(rec.id) });
});
