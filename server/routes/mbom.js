import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';
import { CURRENCIES } from '../costing.js';

export const mbomRouter = Router();
mbomRouter.use(requireAuth);

const clean = (value) => typeof value === 'string' ? value.trim() : '';
const statuses = new Set(['Draft', 'Released', 'Obsolete']);

function findRevision(itemId, revision) {
  return db.prepare(`SELECT r.*, i.item_id AS public_id, i.name AS item_name FROM item_revisions r
    JOIN items i ON i.id = r.item_id WHERE i.item_id = ? AND r.revision = ?`).get(itemId, revision);
}

function mbomLine(row) {
  return db.prepare(`SELECT ml.*, c.item_id, c.name, c.kind, r.revision, r.status, r.material,
      po.name AS operation_name, po.sequence AS operation_sequence, wc.code AS work_center_code, wc.name AS work_center_name
    FROM mbom_lines ml JOIN item_revisions r ON r.id = ml.child_revision_id JOIN items c ON c.id = r.item_id
    LEFT JOIN process_operations po ON po.id = ml.operation_id LEFT JOIN work_centers wc ON wc.id = po.work_center_id
    WHERE ml.id = ?`).get(row.id ?? row);
}

// ---- MBOM lines, nested under an item revision like EBOM ----

mbomRouter.get('/items/:itemId/revisions/:revision/mbom', (req, res) => {
  const parent = findRevision(req.params.itemId, req.params.revision);
  if (!parent) return res.status(404).json({ error: 'revision not found' });
  const lines = db.prepare(`SELECT ml.*, c.item_id, c.name, c.kind, r.revision, r.status, r.material,
      po.name AS operation_name, po.sequence AS operation_sequence, wc.code AS work_center_code, wc.name AS work_center_name
    FROM mbom_lines ml JOIN item_revisions r ON r.id = ml.child_revision_id JOIN items c ON c.id = r.item_id
    LEFT JOIN process_operations po ON po.id = ml.operation_id LEFT JOIN work_centers wc ON wc.id = po.work_center_id
    WHERE ml.parent_revision_id = ? ORDER BY ml.sequence, ml.id`).all(parent.id);
  res.json({ lines });
});

mbomRouter.post('/items/:itemId/revisions/:revision/mbom', requireRole('Designer'), (req, res) => {
  const parent = findRevision(req.params.itemId, req.params.revision);
  const child = findRevision(clean(req.body?.childItemId), clean(req.body?.childRevision));
  if (!parent || !child) return res.status(404).json({ error: 'parent or child revision not found' });
  if (parent.status === 'Released') return res.status(409).json({ error: 'released manufacturing structures are immutable; create a revision first' });
  if (parent.id === child.id) return res.status(400).json({ error: 'a revision cannot contain itself' });
  const quantity = Number(req.body?.quantity ?? 1);
  if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  let operationId = null;
  if (req.body?.operationId !== undefined && req.body.operationId !== null && req.body.operationId !== '') {
    const op = db.prepare('SELECT po.* FROM process_operations po JOIN process_plans pp ON pp.id = po.process_plan_id WHERE po.id = ? AND pp.item_revision_id = ?').get(Number(req.body.operationId), parent.id);
    if (!op) return res.status(400).json({ error: 'operationId must belong to a process plan for this revision' });
    operationId = op.id;
  }
  const created = db.prepare(`INSERT INTO mbom_lines (parent_revision_id, child_revision_id, quantity, find_number, sequence, operation_id, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(parent.id, child.id, quantity, clean(req.body?.findNumber), Number(req.body?.sequence) || 0, operationId, clean(req.body?.notes), req.user.id);
  const line = mbomLine(Number(created.lastInsertRowid));
  audit(req.user.id, 'ADD', 'MBOMLine', line.id, null, line);
  res.status(201).json({ line });
});

mbomRouter.patch('/items/:itemId/revisions/:revision/mbom/:lineId', requireRole('Designer'), (req, res) => {
  const parent = findRevision(req.params.itemId, req.params.revision);
  if (!parent) return res.status(404).json({ error: 'revision not found' });
  const before = db.prepare('SELECT * FROM mbom_lines WHERE id = ? AND parent_revision_id = ?').get(req.params.lineId, parent.id);
  if (!before) return res.status(404).json({ error: 'MBOM line not found' });
  if (parent.status === 'Released') return res.status(409).json({ error: 'released manufacturing structures are immutable' });
  const quantity = req.body?.quantity === undefined ? before.quantity : Number(req.body.quantity);
  if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  const findNumber = req.body?.findNumber === undefined ? before.find_number : clean(req.body.findNumber);
  const sequence = req.body?.sequence === undefined ? before.sequence : Number(req.body.sequence) || 0;
  const notes = req.body?.notes === undefined ? before.notes : clean(req.body.notes);
  let operationId = before.operation_id;
  if (req.body?.operationId !== undefined) {
    if (req.body.operationId === null || req.body.operationId === '') { operationId = null; }
    else {
      const op = db.prepare('SELECT po.* FROM process_operations po JOIN process_plans pp ON pp.id = po.process_plan_id WHERE po.id = ? AND pp.item_revision_id = ?').get(Number(req.body.operationId), parent.id);
      if (!op) return res.status(400).json({ error: 'operationId must belong to a process plan for this revision' });
      operationId = op.id;
    }
  }
  db.prepare("UPDATE mbom_lines SET quantity=?, find_number=?, sequence=?, notes=?, operation_id=?, updated_at=datetime('now') WHERE id=?")
    .run(quantity, findNumber, sequence, notes, operationId, before.id);
  const after = mbomLine(before.id);
  audit(req.user.id, 'UPDATE', 'MBOMLine', before.id, before, after);
  res.json({ line: after });
});

mbomRouter.delete('/items/:itemId/revisions/:revision/mbom/:lineId', requireRole('Designer'), (req, res) => {
  const parent = findRevision(req.params.itemId, req.params.revision);
  if (!parent) return res.status(404).json({ error: 'revision not found' });
  const line = db.prepare('SELECT * FROM mbom_lines WHERE id = ? AND parent_revision_id = ?').get(req.params.lineId, parent.id);
  if (!line) return res.status(404).json({ error: 'MBOM line not found' });
  if (parent.status === 'Released') return res.status(409).json({ error: 'released manufacturing structures are immutable' });
  db.prepare('DELETE FROM mbom_lines WHERE id = ?').run(line.id);
  audit(req.user.id, 'REMOVE', 'MBOMLine', line.id, line, null);
  res.status(204).end();
});

mbomRouter.post('/items/:itemId/revisions/:revision/mbom/seed-from-ebom', requireRole('Designer'), (req, res) => {
  const parent = findRevision(req.params.itemId, req.params.revision);
  if (!parent) return res.status(404).json({ error: 'revision not found' });
  if (parent.status === 'Released') return res.status(409).json({ error: 'released manufacturing structures are immutable; create a revision first' });
  const ebomLines = db.prepare('SELECT * FROM bom_lines WHERE parent_revision_id = ?').all(parent.id);
  const already = new Set(db.prepare('SELECT source_bom_line_id FROM mbom_lines WHERE parent_revision_id = ? AND source_bom_line_id IS NOT NULL').all(parent.id).map((r) => r.source_bom_line_id));
  const insert = db.prepare(`INSERT INTO mbom_lines (parent_revision_id, child_revision_id, quantity, find_number, sequence, source_bom_line_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  let created = 0;
  for (const line of ebomLines) {
    if (already.has(line.id)) continue;
    insert.run(parent.id, line.child_revision_id, line.quantity, line.find_number, 0, line.id, req.user.id);
    created += 1;
  }
  audit(req.user.id, 'SEED_FROM_EBOM', 'ItemRevision', parent.id, null, { created });
  const lines = db.prepare(`SELECT ml.*, c.item_id, c.name, c.kind, r.revision, r.status FROM mbom_lines ml
    JOIN item_revisions r ON r.id = ml.child_revision_id JOIN items c ON c.id = r.item_id
    WHERE ml.parent_revision_id = ? ORDER BY ml.sequence, ml.id`).all(parent.id);
  res.status(created ? 201 : 200).json({ created, lines });
});

mbomRouter.get('/items/:itemId/revisions/:revision/mbom/compare', (req, res) => {
  const parent = findRevision(req.params.itemId, req.params.revision);
  if (!parent) return res.status(404).json({ error: 'revision not found' });
  const ebom = db.prepare(`SELECT bl.id, bl.quantity, bl.find_number, c.item_id, c.name, r.revision
    FROM bom_lines bl JOIN item_revisions r ON r.id = bl.child_revision_id JOIN items c ON c.id = r.item_id
    WHERE bl.parent_revision_id = ?`).all(parent.id);
  const mbom = db.prepare(`SELECT ml.id, ml.quantity, ml.find_number, ml.source_bom_line_id, c.item_id, c.name, r.revision
    FROM mbom_lines ml JOIN item_revisions r ON r.id = ml.child_revision_id JOIN items c ON c.id = r.item_id
    WHERE ml.parent_revision_id = ?`).all(parent.id);
  const sourcedIds = new Set(mbom.filter((m) => m.source_bom_line_id).map((m) => m.source_bom_line_id));
  const ebomOnly = ebom.filter((e) => !sourcedIds.has(e.id));
  const mbomOnly = mbom.filter((m) => !m.source_bom_line_id);
  const matched = mbom.filter((m) => m.source_bom_line_id);
  res.json({ comparison: { ebomOnly, mbomOnly, matched, summary: { ebomCount: ebom.length, mbomCount: mbom.length, missingFromMbom: ebomOnly.length, manufacturingOnly: mbomOnly.length } } });
});

// ---- Process plans and operations ----

function getPlan(id) {
  return db.prepare(`SELECT pp.*, i.item_id, i.name AS item_name, r.revision, u.display_name AS owner_name
    FROM process_plans pp JOIN item_revisions r ON r.id = pp.item_revision_id JOIN items i ON i.id = r.item_id
    LEFT JOIN users u ON u.id = pp.owner_id WHERE pp.id = ? OR pp.process_id = ?`).get(id, id);
}

function planDetail(plan) {
  const operations = db.prepare(`SELECT po.*, wc.code AS work_center_code, wc.name AS work_center_name
    FROM process_operations po LEFT JOIN work_centers wc ON wc.id = po.work_center_id
    WHERE po.process_plan_id = ? ORDER BY po.sequence`).all(plan.id);
  return { ...plan, operations };
}

mbomRouter.get('/process-plans', (req, res) => {
  const itemId = clean(req.query.itemId); const status = clean(req.query.status);
  const clauses = []; const params = [];
  if (itemId) { clauses.push('i.item_id = ?'); params.push(itemId); }
  if (status) { clauses.push('pp.status = ?'); params.push(status); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const plans = db.prepare(`SELECT pp.*, i.item_id, i.name AS item_name, r.revision
    FROM process_plans pp JOIN item_revisions r ON r.id = pp.item_revision_id JOIN items i ON i.id = r.item_id
    ${where} ORDER BY pp.updated_at DESC`).all(...params);
  res.json({ plans });
});

mbomRouter.post('/process-plans', requireRole('Designer'), (req, res) => {
  const revision = findRevision(clean(req.body?.itemId), clean(req.body?.revision));
  if (!revision) return res.status(404).json({ error: 'item revision not found' });
  const name = clean(req.body?.name);
  if (!name) return res.status(400).json({ error: 'name is required' });
  const created = db.prepare(`INSERT INTO process_plans (process_id, item_revision_id, name, description, owner_id, created_by)
    VALUES ('', ?, ?, ?, ?, ?)`).run(revision.id, name, clean(req.body?.description), req.user.id, req.user.id);
  const id = Number(created.lastInsertRowid);
  const publicId = `PP-${String(id).padStart(5, '0')}`;
  db.prepare('UPDATE process_plans SET process_id = ? WHERE id = ?').run(publicId, id);
  const plan = getPlan(id);
  audit(req.user.id, 'CREATE', 'ProcessPlan', id, null, plan);
  res.status(201).json({ plan: planDetail(plan) });
});

mbomRouter.get('/process-plans/:planId', (req, res) => {
  const plan = getPlan(req.params.planId);
  if (!plan) return res.status(404).json({ error: 'process plan not found' });
  res.json({ plan: planDetail(plan) });
});

mbomRouter.patch('/process-plans/:planId', requireRole('Designer'), (req, res) => {
  const before = getPlan(req.params.planId);
  if (!before) return res.status(404).json({ error: 'process plan not found' });
  if (hasObjectAccess(req.user, 'ProcessPlan', before.id, 'Modify') === false) return res.status(403).json({ error: 'insufficient permission (ProcessPlan Modify)' });
  const name = clean(req.body?.name) || before.name;
  const description = req.body?.description === undefined ? before.description : clean(req.body.description);
  const status = req.body?.status === undefined ? before.status : clean(req.body.status);
  if (!statuses.has(status)) return res.status(400).json({ error: 'invalid process plan status' });
  db.prepare("UPDATE process_plans SET name=?, description=?, status=?, updated_at=datetime('now') WHERE id=?").run(name, description, status, before.id);
  const after = getPlan(before.id);
  audit(req.user.id, 'UPDATE', 'ProcessPlan', before.id, before, after);
  res.json({ plan: planDetail(after) });
});

mbomRouter.post('/process-plans/:planId/operations', requireRole('Designer'), (req, res) => {
  const plan = getPlan(req.params.planId);
  if (!plan) return res.status(404).json({ error: 'process plan not found' });
  if (plan.status === 'Released') return res.status(409).json({ error: 'released process plans are immutable' });
  const name = clean(req.body?.name);
  if (!name) return res.status(400).json({ error: 'name is required' });
  const sequence = Number(req.body?.sequence);
  if (!Number.isFinite(sequence) || sequence <= 0) return res.status(400).json({ error: 'sequence must be a positive number' });
  let workCenterId = null;
  if (req.body?.workCenterId) {
    const wc = db.prepare('SELECT id FROM work_centers WHERE id = ?').get(Number(req.body.workCenterId));
    if (!wc) return res.status(400).json({ error: 'work center not found' });
    workCenterId = wc.id;
  }
  const setupMinutes = req.body?.setupMinutes === undefined ? 0 : Number(req.body.setupMinutes);
  const runMinutesPerUnit = req.body?.runMinutesPerUnit === undefined ? 0 : Number(req.body.runMinutesPerUnit);
  if (!Number.isFinite(setupMinutes) || setupMinutes < 0) return res.status(400).json({ error: 'setupMinutes must be zero or greater' });
  if (!Number.isFinite(runMinutesPerUnit) || runMinutesPerUnit < 0) return res.status(400).json({ error: 'runMinutesPerUnit must be zero or greater' });
  try {
    const created = db.prepare(`INSERT INTO process_operations (process_plan_id, sequence, name, description, work_center_id, standard_time_minutes, setup_minutes, run_minutes_per_unit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(plan.id, sequence, name, clean(req.body?.description), workCenterId, Number(req.body?.standardTimeMinutes) || 0, setupMinutes, runMinutesPerUnit);
    const operation = db.prepare('SELECT * FROM process_operations WHERE id = ?').get(Number(created.lastInsertRowid));
    db.prepare("UPDATE process_plans SET updated_at=datetime('now') WHERE id=?").run(plan.id);
    audit(req.user.id, 'ADD_OPERATION', 'ProcessPlan', plan.id, null, operation);
    res.status(201).json({ plan: planDetail(getPlan(plan.id)), operation });
  } catch (error) {
    if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'an operation already exists at that sequence' });
    throw error;
  }
});

mbomRouter.patch('/process-operations/:operationId', requireRole('Designer'), (req, res) => {
  const before = db.prepare(`SELECT po.*, pp.status AS plan_status FROM process_operations po JOIN process_plans pp ON pp.id = po.process_plan_id WHERE po.id = ?`).get(req.params.operationId);
  if (!before) return res.status(404).json({ error: 'operation not found' });
  if (before.plan_status === 'Released') return res.status(409).json({ error: 'released process plans are immutable' });
  const name = clean(req.body?.name) || before.name;
  const description = req.body?.description === undefined ? before.description : clean(req.body.description);
  const standardTimeMinutes = req.body?.standardTimeMinutes === undefined ? before.standard_time_minutes : Number(req.body.standardTimeMinutes) || 0;
  const setupMinutes = req.body?.setupMinutes === undefined ? before.setup_minutes : Number(req.body.setupMinutes);
  const runMinutesPerUnit = req.body?.runMinutesPerUnit === undefined ? before.run_minutes_per_unit : Number(req.body.runMinutesPerUnit);
  if (!Number.isFinite(setupMinutes) || setupMinutes < 0) return res.status(400).json({ error: 'setupMinutes must be zero or greater' });
  if (!Number.isFinite(runMinutesPerUnit) || runMinutesPerUnit < 0) return res.status(400).json({ error: 'runMinutesPerUnit must be zero or greater' });
  let workCenterId = before.work_center_id;
  if (req.body?.workCenterId !== undefined) {
    if (req.body.workCenterId === null || req.body.workCenterId === '') { workCenterId = null; }
    else {
      const wc = db.prepare('SELECT id FROM work_centers WHERE id = ?').get(Number(req.body.workCenterId));
      if (!wc) return res.status(400).json({ error: 'work center not found' });
      workCenterId = wc.id;
    }
  }
  db.prepare('UPDATE process_operations SET name=?, description=?, work_center_id=?, standard_time_minutes=?, setup_minutes=?, run_minutes_per_unit=? WHERE id=?')
    .run(name, description, workCenterId, standardTimeMinutes, setupMinutes, runMinutesPerUnit, before.id);
  const after = db.prepare('SELECT * FROM process_operations WHERE id = ?').get(before.id);
  audit(req.user.id, 'UPDATE_OPERATION', 'ProcessPlan', before.process_plan_id, before, after);
  res.json({ operation: after });
});

mbomRouter.delete('/process-operations/:operationId', requireRole('Designer'), (req, res) => {
  const before = db.prepare(`SELECT po.*, pp.status AS plan_status FROM process_operations po JOIN process_plans pp ON pp.id = po.process_plan_id WHERE po.id = ?`).get(req.params.operationId);
  if (!before) return res.status(404).json({ error: 'operation not found' });
  if (before.plan_status === 'Released') return res.status(409).json({ error: 'released process plans are immutable' });
  db.prepare('UPDATE mbom_lines SET operation_id = NULL WHERE operation_id = ?').run(before.id);
  db.prepare('DELETE FROM process_operations WHERE id = ?').run(before.id);
  audit(req.user.id, 'REMOVE_OPERATION', 'ProcessPlan', before.process_plan_id, before, null);
  res.status(204).end();
});

// ---- Work centers (shared manufacturing master data) ----

mbomRouter.get('/work-centers', (req, res) => {
  const activeOnly = req.query.active === 'true';
  const rows = db.prepare(`SELECT * FROM work_centers ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY code`).all();
  res.json({ workCenters: rows });
});

function rateFields(body, fallback) {
  const laborRate = body?.laborRatePerHour === undefined ? fallback.labor_rate_per_hour : Number(body.laborRatePerHour);
  const machineRate = body?.machineRatePerHour === undefined ? fallback.machine_rate_per_hour : Number(body.machineRatePerHour);
  const overheadRate = body?.overheadRatePerHour === undefined ? fallback.overhead_rate_per_hour : Number(body.overheadRatePerHour);
  const currency = body?.currency === undefined ? fallback.currency : clean(body.currency).toUpperCase();
  for (const [label, value] of [['laborRatePerHour', laborRate], ['machineRatePerHour', machineRate], ['overheadRatePerHour', overheadRate]]) {
    if (!Number.isFinite(value) || value < 0) return { error: `${label} must be zero or greater` };
  }
  if (!CURRENCIES.has(currency)) return { error: `currency must be one of ${[...CURRENCIES].join(', ')}` };
  return { laborRate, machineRate, overheadRate, currency };
}

mbomRouter.post('/work-centers', requireRole('Manager'), (req, res) => {
  const code = clean(req.body?.code); const name = clean(req.body?.name);
  if (!code || !name) return res.status(400).json({ error: 'code and name are required' });
  const rates = rateFields(req.body, { labor_rate_per_hour: 0, machine_rate_per_hour: 0, overhead_rate_per_hour: 0, currency: 'USD' });
  if (rates.error) return res.status(400).json({ error: rates.error });
  try {
    const created = db.prepare(`INSERT INTO work_centers (code, name, department, description, labor_rate_per_hour, machine_rate_per_hour, overhead_rate_per_hour, currency, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(code, name, clean(req.body?.department), clean(req.body?.description), rates.laborRate, rates.machineRate, rates.overheadRate, rates.currency, req.user.id);
    const workCenter = db.prepare('SELECT * FROM work_centers WHERE id = ?').get(Number(created.lastInsertRowid));
    audit(req.user.id, 'CREATE', 'WorkCenter', workCenter.id, null, workCenter);
    res.status(201).json({ workCenter });
  } catch (error) {
    if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'work center code already exists' });
    throw error;
  }
});

mbomRouter.patch('/work-centers/:workCenterId', requireRole('Manager'), (req, res) => {
  const before = db.prepare('SELECT * FROM work_centers WHERE id = ?').get(req.params.workCenterId);
  if (!before) return res.status(404).json({ error: 'work center not found' });
  const name = clean(req.body?.name) || before.name;
  const department = req.body?.department === undefined ? before.department : clean(req.body.department);
  const description = req.body?.description === undefined ? before.description : clean(req.body.description);
  const active = req.body?.active === undefined ? before.active : (req.body.active ? 1 : 0);
  const rates = rateFields(req.body, before);
  if (rates.error) return res.status(400).json({ error: rates.error });
  db.prepare('UPDATE work_centers SET name=?, department=?, description=?, active=?, labor_rate_per_hour=?, machine_rate_per_hour=?, overhead_rate_per_hour=?, currency=? WHERE id=?')
    .run(name, department, description, active, rates.laborRate, rates.machineRate, rates.overheadRate, rates.currency, before.id);
  const after = db.prepare('SELECT * FROM work_centers WHERE id = ?').get(before.id);
  audit(req.user.id, 'UPDATE', 'WorkCenter', before.id, before, after);
  res.json({ workCenter: after });
});
