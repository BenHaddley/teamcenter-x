import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';
import { CURRENCIES, sourcingOptions, quoteIsValid, quoteRow, selectBreak } from '../costing.js';

export const suppliersRouter = Router();
suppliersRouter.use(requireAuth);

const clean = (value) => typeof value === 'string' ? value.trim() : '';
const today = () => new Date().toISOString().slice(0, 10);
const supplierStatuses = new Set(['Prospective', 'Approved', 'On Hold', 'Inactive']);
const quoteStatuses = new Set(['Draft', 'Received', 'Accepted', 'Rejected', 'Expired']);

function getSupplier(id) { return db.prepare('SELECT s.*, u.display_name AS owner_name FROM suppliers s LEFT JOIN users u ON u.id = s.owner_id WHERE s.id = ? OR s.supplier_id = ?').get(id, id); }
function findRevision(itemId, revision) {
  return db.prepare(`SELECT r.*, i.item_id AS public_id, i.name AS item_name, i.id AS item_pk FROM item_revisions r
    JOIN items i ON i.id = r.item_id WHERE i.item_id = ? AND r.revision = ?`).get(itemId, revision);
}
function supplierPartDetail(id) {
  return db.prepare(`SELECT sp.*, s.supplier_id AS supplier_code, s.name AS supplier_name, i.item_id, i.name AS item_name, r.revision
    FROM supplier_parts sp JOIN suppliers s ON s.id = sp.supplier_id JOIN items i ON i.id = sp.item_id
    LEFT JOIN item_revisions r ON r.id = sp.item_revision_id WHERE sp.id = ?`).get(id);
}
function quoteDetail(id) {
  const quote = db.prepare('SELECT * FROM supplier_quotes WHERE id = ? OR quote_id = ?').get(id, id);
  if (!quote) return null;
  const breaks = db.prepare('SELECT * FROM quote_breaks WHERE quote_id = ? ORDER BY min_quantity').all(quote.id);
  return { ...quote, breaks, supplierPart: supplierPartDetail(quote.supplier_part_id) };
}

// ---- Suppliers ----

suppliersRouter.get('/suppliers', (req, res) => {
  const status = clean(req.query.status); const q = clean(req.query.q); const approved = req.query.approved;
  const clauses = []; const params = [];
  if (status) { clauses.push('status = ?'); params.push(status); }
  if (q) { clauses.push('(name LIKE ? OR supplier_id LIKE ? OR country LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  let suppliers = db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM supplier_parts sp WHERE sp.supplier_id = s.id) AS part_count
    FROM suppliers s ${where} ORDER BY s.name`).all(...params);
  if (approved === 'true') suppliers = suppliers.filter((s) => s.status === 'Approved');
  res.json({ suppliers, total: suppliers.length });
});

suppliersRouter.post('/suppliers', requireRole('Designer'), (req, res) => {
  const name = clean(req.body?.name); if (!name) return res.status(400).json({ error: 'name is required' });
  const status = clean(req.body?.status) || 'Prospective';
  if (!supplierStatuses.has(status)) return res.status(400).json({ error: 'invalid supplier status' });
  if (status === 'Approved' && (req.body?.confirmApproval !== true) && (req.user.role !== 'Manager' && req.user.role !== 'Administrator')) {
    return res.status(403).json({ error: 'only a Manager can create a supplier already marked Approved' });
  }
  const created = db.prepare(`INSERT INTO suppliers (supplier_id, name, status, description, contact_name, email, phone, website, country, preferred, owner_id, created_by)
    VALUES ('', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(name, status, clean(req.body?.description), clean(req.body?.contactName),
    clean(req.body?.email), clean(req.body?.phone), clean(req.body?.website), clean(req.body?.country), req.body?.preferred ? 1 : 0, req.user.id, req.user.id);
  const id = Number(created.lastInsertRowid);
  db.prepare('UPDATE suppliers SET supplier_id = ? WHERE id = ?').run(`SUP-${String(id).padStart(5, '0')}`, id);
  const supplier = getSupplier(id);
  audit(req.user.id, 'CREATE', 'Supplier', id, null, supplier);
  res.status(201).json({ supplier });
});

suppliersRouter.get('/suppliers/:supplierId', (req, res) => {
  const supplier = getSupplier(req.params.supplierId);
  if (!supplier) return res.status(404).json({ error: 'supplier not found' });
  const parts = db.prepare(`SELECT sp.*, i.item_id, i.name AS item_name, r.revision FROM supplier_parts sp
    JOIN items i ON i.id = sp.item_id LEFT JOIN item_revisions r ON r.id = sp.item_revision_id
    WHERE sp.supplier_id = ? ORDER BY sp.created_at DESC`).all(supplier.id);
  const history = db.prepare(`SELECT a.*, u.display_name AS user_name FROM audit_events a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.entity_type = 'Supplier' AND a.entity_id = ? ORDER BY a.id DESC LIMIT 100`).all(String(supplier.id));
  res.json({ supplier: { ...supplier, parts, history } });
});

suppliersRouter.patch('/suppliers/:supplierId', requireRole('Designer'), (req, res) => {
  const before = getSupplier(req.params.supplierId);
  if (!before) return res.status(404).json({ error: 'supplier not found' });
  if (hasObjectAccess(req.user, 'Supplier', before.id, 'Modify') === false) return res.status(403).json({ error: 'insufficient permission (Supplier Modify)' });
  const status = req.body?.status === undefined ? before.status : clean(req.body.status);
  if (!supplierStatuses.has(status)) return res.status(400).json({ error: 'invalid supplier status' });
  if (status === 'Approved' && before.status !== 'Approved' && req.user.role !== 'Manager' && req.user.role !== 'Administrator') {
    return res.status(403).json({ error: 'only a Manager can approve a supplier' });
  }
  const fields = {
    name: req.body?.name === undefined ? before.name : clean(req.body.name) || before.name,
    description: req.body?.description === undefined ? before.description : clean(req.body.description),
    contact_name: req.body?.contactName === undefined ? before.contact_name : clean(req.body.contactName),
    email: req.body?.email === undefined ? before.email : clean(req.body.email),
    phone: req.body?.phone === undefined ? before.phone : clean(req.body.phone),
    website: req.body?.website === undefined ? before.website : clean(req.body.website),
    country: req.body?.country === undefined ? before.country : clean(req.body.country),
    preferred: req.body?.preferred === undefined ? before.preferred : (req.body.preferred ? 1 : 0),
  };
  db.prepare(`UPDATE suppliers SET name=?, status=?, description=?, contact_name=?, email=?, phone=?, website=?, country=?, preferred=?, updated_at=datetime('now') WHERE id=?`)
    .run(fields.name, status, fields.description, fields.contact_name, fields.email, fields.phone, fields.website, fields.country, fields.preferred, before.id);
  const after = getSupplier(before.id);
  audit(req.user.id, 'UPDATE', 'Supplier', before.id, before, after);
  res.json({ supplier: after });
});

// ---- Supplier-part relationships ----

suppliersRouter.post('/suppliers/:supplierId/parts', requireRole('Designer'), (req, res) => {
  const supplier = getSupplier(req.params.supplierId);
  if (!supplier) return res.status(404).json({ error: 'supplier not found' });
  const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(clean(req.body?.itemId));
  if (!item) return res.status(404).json({ error: 'item not found' });
  let revisionId = null;
  if (req.body?.revision) {
    const rev = findRevision(item.item_id, clean(req.body.revision));
    if (!rev) return res.status(404).json({ error: 'item revision not found' });
    revisionId = rev.id;
  }
  const supplierPartNumber = clean(req.body?.supplierPartNumber);
  const duplicate = db.prepare(`SELECT id FROM supplier_parts WHERE supplier_id=? AND item_id=? AND IFNULL(item_revision_id,-1)=IFNULL(?,-1) AND supplier_part_number=?`)
    .get(supplier.id, item.id, revisionId, supplierPartNumber);
  if (duplicate) return res.status(409).json({ error: 'this supplier-part relationship already exists' });
  const leadTime = req.body?.leadTimeDays === undefined ? 0 : Number(req.body.leadTimeDays);
  if (!Number.isFinite(leadTime) || leadTime < 0) return res.status(400).json({ error: 'leadTimeDays must be a non-negative number' });
  const minOrderQuantity = req.body?.minOrderQuantity === undefined ? 1 : Number(req.body.minOrderQuantity);
  if (!Number.isFinite(minOrderQuantity) || minOrderQuantity <= 0) return res.status(400).json({ error: 'minOrderQuantity must be greater than zero' });
  const created = db.prepare(`INSERT INTO supplier_parts (supplier_id, item_id, item_revision_id, supplier_part_number, manufacturer_part_number,
      approved, preferred, min_order_quantity, lead_time_days, effective_from, effective_to, sourcing_status, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(supplier.id, item.id, revisionId, supplierPartNumber, clean(req.body?.manufacturerPartNumber),
    req.body?.approved ? 1 : 0, req.body?.preferred ? 1 : 0, minOrderQuantity, leadTime, req.body?.effectiveFrom || null, req.body?.effectiveTo || null,
    clean(req.body?.sourcingStatus) || 'Active', clean(req.body?.notes), req.user.id);
  const part = supplierPartDetail(Number(created.lastInsertRowid));
  audit(req.user.id, 'ADD_PART', 'Supplier', supplier.id, null, part);
  res.status(201).json({ part });
});

suppliersRouter.get('/suppliers/:supplierId/parts', (req, res) => {
  const supplier = getSupplier(req.params.supplierId);
  if (!supplier) return res.status(404).json({ error: 'supplier not found' });
  const parts = db.prepare(`SELECT sp.*, i.item_id, i.name AS item_name, r.revision FROM supplier_parts sp
    JOIN items i ON i.id = sp.item_id LEFT JOIN item_revisions r ON r.id = sp.item_revision_id WHERE sp.supplier_id = ?`).all(supplier.id);
  res.json({ parts });
});

suppliersRouter.patch('/supplier-parts/:partId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM supplier_parts WHERE id = ?').get(req.params.partId);
  if (!before) return res.status(404).json({ error: 'supplier-part relationship not found' });
  const leadTime = req.body?.leadTimeDays === undefined ? before.lead_time_days : Number(req.body.leadTimeDays);
  if (!Number.isFinite(leadTime) || leadTime < 0) return res.status(400).json({ error: 'leadTimeDays must be a non-negative number' });
  const minOrderQuantity = req.body?.minOrderQuantity === undefined ? before.min_order_quantity : Number(req.body.minOrderQuantity);
  if (!Number.isFinite(minOrderQuantity) || minOrderQuantity <= 0) return res.status(400).json({ error: 'minOrderQuantity must be greater than zero' });
  db.prepare(`UPDATE supplier_parts SET supplier_part_number=?, manufacturer_part_number=?, approved=?, preferred=?, min_order_quantity=?, lead_time_days=?,
      effective_from=?, effective_to=?, sourcing_status=?, notes=?, updated_at=datetime('now') WHERE id=?`)
    .run(req.body?.supplierPartNumber === undefined ? before.supplier_part_number : clean(req.body.supplierPartNumber),
      req.body?.manufacturerPartNumber === undefined ? before.manufacturer_part_number : clean(req.body.manufacturerPartNumber),
      req.body?.approved === undefined ? before.approved : (req.body.approved ? 1 : 0),
      req.body?.preferred === undefined ? before.preferred : (req.body.preferred ? 1 : 0),
      minOrderQuantity, leadTime,
      req.body?.effectiveFrom === undefined ? before.effective_from : (req.body.effectiveFrom || null),
      req.body?.effectiveTo === undefined ? before.effective_to : (req.body.effectiveTo || null),
      req.body?.sourcingStatus === undefined ? before.sourcing_status : clean(req.body.sourcingStatus),
      req.body?.notes === undefined ? before.notes : clean(req.body.notes), before.id);
  const after = supplierPartDetail(before.id);
  audit(req.user.id, 'UPDATE_PART', 'Supplier', before.supplier_id, before, after);
  res.json({ part: after });
});

suppliersRouter.delete('/supplier-parts/:partId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM supplier_parts WHERE id = ?').get(req.params.partId);
  if (!before) return res.status(404).json({ error: 'supplier-part relationship not found' });
  db.prepare('DELETE FROM supplier_parts WHERE id = ?').run(before.id);
  audit(req.user.id, 'REMOVE_PART', 'Supplier', before.supplier_id, before, null);
  res.status(204).end();
});

// ---- Quotes ----

suppliersRouter.post('/supplier-parts/:partId/quotes', requireRole('Designer'), (req, res) => {
  const part = db.prepare('SELECT * FROM supplier_parts WHERE id = ?').get(req.params.partId);
  if (!part) return res.status(404).json({ error: 'supplier-part relationship not found' });
  const currency = clean(req.body?.currency).toUpperCase();
  if (!CURRENCIES.has(currency)) return res.status(400).json({ error: `currency must be one of ${[...CURRENCIES].join(', ')}` });
  const breaksInput = Array.isArray(req.body?.breaks) ? req.body.breaks : [];
  if (breaksInput.length === 0) return res.status(400).json({ error: 'at least one quantity break is required' });
  for (const b of breaksInput) {
    const minQty = Number(b.minQuantity); const unitCost = Number(b.unitCost);
    if (!Number.isFinite(minQty) || minQty <= 0) return res.status(400).json({ error: 'each break minQuantity must be greater than zero' });
    if (!Number.isFinite(unitCost) || unitCost < 0) return res.status(400).json({ error: 'each break unitCost must be zero or greater' });
  }
  const status = clean(req.body?.status) || 'Draft';
  if (!quoteStatuses.has(status)) return res.status(400).json({ error: 'invalid quote status' });
  const created = db.prepare(`INSERT INTO supplier_quotes (quote_id, supplier_part_id, currency, reference, status, valid_from, valid_to, dataset_id, created_by)
    VALUES ('', ?, ?, ?, ?, ?, ?, ?, ?)`).run(part.id, currency, clean(req.body?.reference), status, req.body?.validFrom || null, req.body?.validTo || null,
    Number(req.body?.datasetId) || null, req.user.id);
  const id = Number(created.lastInsertRowid);
  db.prepare('UPDATE supplier_quotes SET quote_id = ? WHERE id = ?').run(`Q-${String(id).padStart(5, '0')}`, id);
  const insertBreak = db.prepare('INSERT INTO quote_breaks (quote_id, min_quantity, unit_cost) VALUES (?, ?, ?)');
  for (const b of breaksInput) insertBreak.run(id, Number(b.minQuantity), Number(b.unitCost));
  const quote = quoteDetail(id);
  audit(req.user.id, 'CREATE', 'Quote', id, null, quote);
  res.status(201).json({ quote });
});

suppliersRouter.get('/supplier-parts/:partId/quotes', (req, res) => {
  const part = db.prepare('SELECT * FROM supplier_parts WHERE id = ?').get(req.params.partId);
  if (!part) return res.status(404).json({ error: 'supplier-part relationship not found' });
  const quotes = db.prepare('SELECT * FROM supplier_quotes WHERE supplier_part_id = ? ORDER BY created_at DESC').all(part.id)
    .map((q) => ({ ...q, breaks: db.prepare('SELECT * FROM quote_breaks WHERE quote_id = ? ORDER BY min_quantity').all(q.id) }));
  res.json({ quotes });
});

suppliersRouter.get('/quotes/:quoteId', (req, res) => {
  const quote = quoteDetail(req.params.quoteId);
  if (!quote) return res.status(404).json({ error: 'quote not found' });
  res.json({ quote });
});

suppliersRouter.patch('/quotes/:quoteId/status', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM supplier_quotes WHERE id = ? OR quote_id = ?').get(req.params.quoteId, req.params.quoteId);
  if (!before) return res.status(404).json({ error: 'quote not found' });
  const status = clean(req.body?.status);
  if (!quoteStatuses.has(status)) return res.status(400).json({ error: 'invalid quote status' });
  db.prepare("UPDATE supplier_quotes SET status=?, updated_at=datetime('now') WHERE id=?").run(status, before.id);
  const after = quoteDetail(before.id);
  audit(req.user.id, 'UPDATE_STATUS', 'Quote', before.id, before, after);
  res.json({ quote: after });
});

// ---- Sourcing ----

suppliersRouter.get('/items/:itemId/revisions/:revision/sourcing-options', (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const quantity = Number(req.query.quantity) || 1;
  const asOf = clean(req.query.asOf) || today();
  res.json({ options: sourcingOptions(revision.id, quantity, asOf) });
});

suppliersRouter.get('/items/:itemId/revisions/:revision/sourcing-selection', (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const selection = db.prepare('SELECT * FROM sourcing_selections WHERE item_revision_id = ?').get(revision.id);
  if (!selection) return res.json({ selection: null });
  const quote = quoteRow(selection.quote_id);
  const asOf = clean(req.query.asOf) || today();
  res.json({ selection: { ...selection, quote, stale: quote ? !quoteIsValid(quote, asOf) : true } });
});

suppliersRouter.post('/items/:itemId/revisions/:revision/sourcing-selection', requireRole('Designer'), (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const quote = quoteRow(Number(req.body?.quoteId) || 0);
  if (!quote) return res.status(404).json({ error: 'quote not found' });
  if (quote.item_id !== revision.item_pk) return res.status(400).json({ error: 'quote does not belong to a supplier-part relationship for this item' });
  if (quote.item_revision_id && quote.item_revision_id !== revision.id) return res.status(400).json({ error: 'quote is scoped to a different item revision' });
  if (req.body?.requireApproved && !quote.part_approved) return res.status(409).json({ error: 'this supplier is not Approved and requireApproved was set' });
  const before = db.prepare('SELECT * FROM sourcing_selections WHERE item_revision_id = ?').get(revision.id);
  db.prepare(`INSERT INTO sourcing_selections (item_revision_id, quote_id, selected_by, notes) VALUES (?, ?, ?, ?)
    ON CONFLICT(item_revision_id) DO UPDATE SET quote_id=excluded.quote_id, selected_by=excluded.selected_by, selected_at=datetime('now'), notes=excluded.notes`)
    .run(revision.id, quote.id, req.user.id, clean(req.body?.notes));
  const after = db.prepare('SELECT * FROM sourcing_selections WHERE item_revision_id = ?').get(revision.id);
  audit(req.user.id, 'SELECT_SOURCING', 'ItemRevision', revision.id, before, after);
  res.status(201).json({ selection: after });
});

suppliersRouter.delete('/items/:itemId/revisions/:revision/sourcing-selection', requireRole('Designer'), (req, res) => {
  const revision = findRevision(req.params.itemId, req.params.revision);
  if (!revision) return res.status(404).json({ error: 'revision not found' });
  const before = db.prepare('SELECT * FROM sourcing_selections WHERE item_revision_id = ?').get(revision.id);
  if (!before) return res.status(404).json({ error: 'no sourcing selection to clear' });
  db.prepare('DELETE FROM sourcing_selections WHERE item_revision_id = ?').run(revision.id);
  audit(req.user.id, 'CLEAR_SOURCING', 'ItemRevision', revision.id, before, null);
  res.status(204).end();
});
