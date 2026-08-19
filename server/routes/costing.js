import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { CURRENCIES, COST_CATEGORIES, calculateCost, compareEbomMbom } from '../costing.js';

export const costingRouter = Router();
costingRouter.use(requireAuth);

const clean = (value) => typeof value === 'string' ? value.trim() : '';
const today = () => new Date().toISOString().slice(0, 10);
const methods = new Set(['EBOM', 'MBOM']);

function findRevision(itemId, revision) {
  return db.prepare(`SELECT r.*, i.item_id AS public_id, i.name AS item_name FROM item_revisions r
    JOIN items i ON i.id = r.item_id WHERE i.item_id = ? AND r.revision = ?`).get(itemId, revision);
}
function readQuery(req) {
  const method = (clean(req.query.method) || 'EBOM').toUpperCase();
  const quantity = req.query.quantity === undefined ? 1 : Number(req.query.quantity);
  const asOf = clean(req.query.asOf) || today();
  return { method, quantity, asOf };
}

// ---- Cost records (manual cost inputs) ----

costingRouter.get('/items/:itemId/revisions/:revision/cost-records', (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const records = db.prepare('SELECT * FROM cost_records WHERE item_revision_id = ? ORDER BY category, effective_from DESC').all(revision.id);
  res.json({ records });
});

costingRouter.post('/items/:itemId/revisions/:revision/cost-records', requireRole('Designer'), (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const category = clean(req.body?.category);
  if (!COST_CATEGORIES.has(category)) return res.status(400).json({ error: `category must be one of ${[...COST_CATEGORIES].join(', ')}` });
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: 'amount must be zero or greater' });
  const currency = clean(req.body?.currency).toUpperCase();
  if (!CURRENCIES.has(currency)) return res.status(400).json({ error: `currency must be one of ${[...CURRENCIES].join(', ')}` });
  const created = db.prepare(`INSERT INTO cost_records (item_revision_id, category, amount, currency, effective_from, effective_to, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(revision.id, category, amount, currency, req.body?.effectiveFrom || null, req.body?.effectiveTo || null, clean(req.body?.notes), req.user.id);
  const record = db.prepare('SELECT * FROM cost_records WHERE id = ?').get(Number(created.lastInsertRowid));
  audit(req.user.id, 'CREATE', 'CostRecord', record.id, null, record);
  res.status(201).json({ record });
});

costingRouter.delete('/cost-records/:recordId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM cost_records WHERE id = ?').get(req.params.recordId);
  if (!before) return res.status(404).json({ error: 'cost record not found' });
  db.prepare('DELETE FROM cost_records WHERE id = ?').run(before.id);
  audit(req.user.id, 'DELETE', 'CostRecord', before.id, before, null);
  res.status(204).end();
});

// ---- Calculation ----

costingRouter.get('/items/:itemId/revisions/:revision/cost', (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const { method, quantity, asOf } = readQuery(req);
  if (!methods.has(method)) return res.status(400).json({ error: 'method must be EBOM or MBOM' });
  if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  res.json({ cost: calculateCost(revision.id, method, quantity, asOf) });
});

costingRouter.get('/items/:itemId/revisions/:revision/cost/compare', (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const { quantity, asOf } = readQuery(req);
  if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  res.json({ comparison: compareEbomMbom(revision.id, quantity, asOf) });
});

// ---- Snapshots ----

function snapshotDetail(row) {
  return { ...row, breakdown: JSON.parse(row.breakdown_json), warnings: JSON.parse(row.warnings_json), breakdown_json: undefined, warnings_json: undefined };
}

costingRouter.post('/items/:itemId/revisions/:revision/cost-snapshots', requireRole('Designer'), (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const method = (clean(req.body?.method) || 'EBOM').toUpperCase();
  if (!methods.has(method)) return res.status(400).json({ error: 'method must be EBOM or MBOM' });
  const quantity = req.body?.quantity === undefined ? 1 : Number(req.body.quantity);
  if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  const asOf = clean(req.body?.asOf) || today();
  const result = calculateCost(revision.id, method, quantity, asOf);
  const created = db.prepare(`INSERT INTO cost_snapshots (snapshot_id, item_revision_id, method, quantity, as_of_date, currency, total, completeness, breakdown_json, warnings_json, created_by)
    VALUES ('', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(revision.id, method, quantity, asOf, result.currency, result.total, result.completeness,
    JSON.stringify(result.tree), JSON.stringify(result.warnings), req.user.id);
  const id = Number(created.lastInsertRowid);
  db.prepare('UPDATE cost_snapshots SET snapshot_id = ? WHERE id = ?').run(`CS-${String(id).padStart(5, '0')}`, id);
  const snapshot = db.prepare('SELECT * FROM cost_snapshots WHERE id = ?').get(id);
  audit(req.user.id, 'CREATE', 'CostSnapshot', id, null, { snapshotId: snapshot.snapshot_id, method, quantity, total: result.total, completeness: result.completeness });
  res.status(201).json({ snapshot: snapshotDetail(snapshot) });
});

costingRouter.get('/items/:itemId/revisions/:revision/cost-snapshots', (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const snapshots = db.prepare('SELECT id, snapshot_id, method, quantity, as_of_date, currency, total, completeness, created_at FROM cost_snapshots WHERE item_revision_id = ? ORDER BY created_at DESC').all(revision.id);
  res.json({ snapshots });
});

costingRouter.get('/cost-snapshots/compare', (req, res) => {
  const a = db.prepare('SELECT * FROM cost_snapshots WHERE id = ? OR snapshot_id = ?').get(req.query.a, req.query.a);
  const b = db.prepare('SELECT * FROM cost_snapshots WHERE id = ? OR snapshot_id = ?').get(req.query.b, req.query.b);
  if (!a || !b) return res.status(404).json({ error: 'one or both snapshots not found' });
  res.json({ comparison: compareSnapshots(a, b) });
});

costingRouter.get('/cost-snapshots/:snapshotId', (req, res) => {
  const snapshot = db.prepare('SELECT * FROM cost_snapshots WHERE id = ? OR snapshot_id = ?').get(req.params.snapshotId, req.params.snapshotId);
  if (!snapshot) return res.status(404).json({ error: 'snapshot not found' });
  res.json({ snapshot: snapshotDetail(snapshot) });
});

function flattenLines(node, path = '') {
  const here = node.item_id ? `${node.item_id}${node.revision ? `/${node.revision}` : ''}` : node.name;
  const fullPath = path ? `${path} → ${here}` : here;
  const lines = node.children.length === 0 ? [{ path: fullPath, type: node.type, unitCost: node.unitCost, extendedCost: node.extendedCost, currency: node.currency, missing: node.missing }] : [];
  for (const child of node.children) lines.push(...flattenLines(child, fullPath));
  return lines;
}

function compareSnapshots(a, b) {
  const aTree = JSON.parse(a.breakdown_json); const bTree = JSON.parse(b.breakdown_json);
  const aLines = flattenLines(aTree); const bLines = flattenLines(bTree);
  const aByPath = new Map(aLines.map((l) => [l.path, l]));
  const bByPath = new Map(bLines.map((l) => [l.path, l]));
  const added = bLines.filter((l) => !aByPath.has(l.path)).map((l) => l.path);
  const removed = aLines.filter((l) => !bByPath.has(l.path)).map((l) => l.path);
  const changed = [];
  for (const [path, aLine] of aByPath) {
    const bLine = bByPath.get(path); if (!bLine) continue;
    const wasMissing = aLine.missing; const nowMissing = bLine.missing;
    if (aLine.extendedCost !== bLine.extendedCost || wasMissing !== nowMissing) {
      changed.push({ path, before: aLine.extendedCost, after: bLine.extendedCost, becameKnown: wasMissing && !nowMissing, becameMissing: !wasMissing && nowMissing });
    }
  }
  return {
    quantityChanged: a.quantity !== b.quantity, quantityBefore: a.quantity, quantityAfter: b.quantity,
    totalBefore: a.total, totalAfter: b.total, totalChanged: a.total !== b.total,
    currencyBefore: a.currency, currencyAfter: b.currency,
    completenessBefore: a.completeness, completenessAfter: b.completeness,
    added, removed, changed,
  };
}

// ---- Change cost impact ----

costingRouter.get('/changes/:changeId/cost-impact', (req, res) => {
  const change = db.prepare('SELECT * FROM changes WHERE id = ? OR change_id = ?').get(req.params.changeId, req.params.changeId);
  if (!change) return res.status(404).json({ error: 'change not found' });
  const { method, quantity, asOf } = readQuery(req);
  if (!methods.has(method)) return res.status(400).json({ error: 'method must be EBOM or MBOM' });
  const relations = db.prepare(`SELECT ci.*, i.item_id, r.revision AS before_revision, nr.revision AS after_revision
    FROM change_items ci JOIN item_revisions r ON r.id = ci.item_revision_id JOIN items i ON i.id = r.item_id
    LEFT JOIN item_revisions nr ON nr.id = ci.new_revision_id WHERE ci.change_id = ?`).all(change.id);
  const impact = relations.map((rel) => {
    if (!rel.new_revision_id) return { itemId: rel.item_id, beforeRevision: rel.before_revision, afterRevision: null, status: 'not yet implemented — no cost delta available' };
    const before = calculateCost(rel.item_revision_id, method, quantity, asOf);
    const after = calculateCost(rel.new_revision_id, method, quantity, asOf);
    const comparable = before.total != null && after.total != null && before.currency === after.currency;
    return {
      itemId: rel.item_id, beforeRevision: rel.before_revision, afterRevision: rel.after_revision,
      beforeTotal: before.total, afterTotal: after.total, currency: comparable ? before.currency : null,
      delta: comparable ? Math.round((after.total - before.total) * 100) / 100 : null,
      beforeComplete: before.completeness === 'Complete', afterComplete: after.completeness === 'Complete',
    };
  });
  res.json({ changeId: change.change_id, method, quantity, asOf, impact });
});
