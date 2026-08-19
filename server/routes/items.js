import { Router } from 'express';
import { copyFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';

export const itemsRouter = Router();
itemsRouter.use(requireAuth);
const allowedKinds = new Set(['Part', 'Assembly', 'Document']);
const allowedStatuses = new Set(['In Work', 'In Review', 'Released', 'Obsolete']);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const routeDir=path.dirname(fileURLToPath(import.meta.url));const vaultPath=process.env.TCX_VAULT_PATH||path.join(routeDir,'..','..','data','vault');
const latestRevision = (itemPk) => db.prepare('SELECT * FROM item_revisions WHERE item_id = ? ORDER BY revision DESC LIMIT 1').get(itemPk);
function transaction(work) { db.exec('BEGIN IMMEDIATE'); try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; } }
function nextRevision(current) { return /^[A-Y]$/.test(current) ? String.fromCharCode(current.charCodeAt(0) + 1) : `${current}.1`; }

itemsRouter.get('/', (req, res) => {
  const q = clean(req.query.q); const kind = clean(req.query.kind); const status = clean(req.query.status);
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const clauses = []; const params = [];
  if (q) { clauses.push('(i.item_id LIKE ? OR i.name LIKE ? OR i.description LIKE ? OR i.part_number LIKE ?)'); params.push(...Array(4).fill(`%${q}%`)); }
  if (kind) { clauses.push('i.kind = ?'); params.push(kind); }
  if (status) { clauses.push('r.status = ?'); params.push(status); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const base = `FROM items i JOIN item_revisions r ON r.id = (SELECT id FROM item_revisions WHERE item_id = i.id ORDER BY revision DESC LIMIT 1) ${where}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...params).n;
  const items = db.prepare(`SELECT i.id, i.item_id, i.name, i.description, i.part_number, i.kind, i.updated_at,
    r.id AS revision_id, r.revision, r.status, r.release_status, r.owner, r.material, r.version ${base}
    ORDER BY i.updated_at DESC, i.item_id LIMIT ? OFFSET ?`).all(...params, limit, offset);
  res.json({ items, total, limit, offset });
});

itemsRouter.post('/', requireRole('Designer'), (req, res) => {
  const itemId = clean(req.body?.itemId); const name = clean(req.body?.name); const kind = clean(req.body?.kind) || 'Part';
  if (!/^[A-Za-z0-9._-]{2,32}$/.test(itemId)) return res.status(400).json({ error: 'itemId must be 2-32 letters, numbers, dots, underscores, or hyphens' });
  if (!name) return res.status(400).json({ error: 'name is required' });
  if (!allowedKinds.has(kind)) return res.status(400).json({ error: 'unsupported item kind' });
  try {
    const result = transaction(() => {
      const created = db.prepare(`INSERT INTO items (item_id, name, description, part_number, kind, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))`).run(itemId, name, clean(req.body.description), clean(req.body.partNumber), kind);
      const rev = db.prepare(`INSERT INTO item_revisions (item_id, revision, owner, part_category, material)
        VALUES (?, 'A', ?, ?, ?)`).run(created.lastInsertRowid, req.user.username, kind, clean(req.body.material));
      const item = { id: Number(created.lastInsertRowid), item_id: itemId, name, kind, revision: 'A', revision_id: Number(rev.lastInsertRowid), status: 'In Work' };
      audit(req.user.id, 'CREATE', 'Item', itemId, null, item); return item;
    });
    res.status(201).json({ item: result });
  } catch (error) { if (error.code === 'ERR_SQLITE_ERROR' && error.message.includes('UNIQUE')) return res.status(409).json({ error: 'item ID already exists' }); throw error; }
});

itemsRouter.get('/:itemId', (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.itemId);
  if (!item) return res.status(404).json({ error: 'item not found' });
  const revisions = db.prepare('SELECT * FROM item_revisions WHERE item_id = ? ORDER BY revision').all(item.id);
  const datasets = db.prepare(`SELECT d.* FROM datasets d WHERE d.item_revision_id IN (SELECT id FROM item_revisions WHERE item_id = ?)`).all(item.id)
    .filter((record) => hasObjectAccess(req.user, 'Dataset', record.id, 'Read') !== false);
  const requestedRevision = clean(req.query.revision); const rule=clean(req.query.rule)||'Latest Working';
  const current = requestedRevision ? revisions.find((revision) => revision.revision === requestedRevision)
    : rule==='Latest Released' ? [...revisions].reverse().find((revision)=>revision.status==='Released')
    : [...revisions].reverse().find((revision)=>revision.status!=='Obsolete');
  if (requestedRevision && !current) return res.status(404).json({ error: 'revision not found' });
  const bom = current ? db.prepare(`SELECT bl.id AS line_id, bl.quantity, bl.find_number, c.item_id, c.name, c.kind, r.id AS revision_id, r.revision, r.status, r.material
    FROM bom_lines bl JOIN item_revisions r ON r.id = bl.child_revision_id JOIN items c ON c.id = r.item_id
    WHERE bl.parent_revision_id = ? ORDER BY CAST(bl.find_number AS INTEGER), bl.id`).all(current.id) : [];
  const history = db.prepare(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.created_at, u.display_name AS user
    FROM audit_events a LEFT JOIN users u ON u.id = a.user_id WHERE (a.entity_type = 'Item' AND a.entity_id = ?) OR
    (a.entity_type = 'ItemRevision' AND a.entity_id IN (SELECT CAST(id AS TEXT) FROM item_revisions WHERE item_id = ?)) ORDER BY a.id DESC LIMIT 100`).all(item.item_id, item.id);
  res.json({ item, revisions, currentRevision: current || null, revisionRule:requestedRevision?'Precise':rule, datasets, bom, history });
});

itemsRouter.get('/:itemId/revision-rules', (req,res)=>{const item=db.prepare('SELECT id FROM items WHERE item_id=?').get(req.params.itemId);if(!item)return res.status(404).json({error:'item not found'});res.json({rules:[{id:'Latest Working',description:'Newest non-obsolete revision'},{id:'Latest Released',description:'Newest released revision'},{id:'Precise',description:'Explicitly selected revision'}]})});

itemsRouter.post('/:itemId/revisions/:revision/reserve',requireRole('Designer'),(req,res)=>{const before=db.prepare(`SELECT r.*,u.display_name AS reserved_by_name FROM item_revisions r JOIN items i ON i.id=r.item_id LEFT JOIN users u ON u.id=r.reserved_by WHERE i.item_id=? AND r.revision=?`).get(req.params.itemId,req.params.revision);if(!before)return res.status(404).json({error:'revision not found'});if(before.status!=='In Work')return res.status(409).json({error:'only an In Work revision can be reserved'});if(before.reserved_by&&before.reserved_by!==req.user.id)return res.status(409).json({error:`revision is reserved by ${before.reserved_by_name||'another user'}`});db.prepare("UPDATE item_revisions SET reserved_by=?,reserved_at=datetime('now') WHERE id=?").run(req.user.id,before.id);const after=db.prepare('SELECT * FROM item_revisions WHERE id=?').get(before.id);audit(req.user.id,'RESERVE','ItemRevision',before.id,before,after);res.json({revision:after})});

itemsRouter.post('/:itemId/revisions/:revision/check-in',requireRole('Designer'),(req,res)=>{const before=db.prepare(`SELECT r.* FROM item_revisions r JOIN items i ON i.id=r.item_id WHERE i.item_id=? AND r.revision=?`).get(req.params.itemId,req.params.revision);if(!before)return res.status(404).json({error:'revision not found'});if(!before.reserved_by)return res.status(409).json({error:'revision is not reserved'});if(before.reserved_by!==req.user.id&&req.user.role!=='Administrator')return res.status(403).json({error:'only the reserving user can check in this revision'});db.prepare('UPDATE item_revisions SET reserved_by=NULL,reserved_at=NULL,date_modified=date(\'now\') WHERE id=?').run(before.id);const after=db.prepare('SELECT * FROM item_revisions WHERE id=?').get(before.id);audit(req.user.id,'CHECK_IN','ItemRevision',before.id,before,after);res.json({revision:after})});

itemsRouter.patch('/:itemId', requireRole('Designer'), (req, res) => {
  const before = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.itemId);
  if (!before) return res.status(404).json({ error: 'item not found' });
  const name = clean(req.body?.name) || before.name; const description = req.body?.description === undefined ? before.description : clean(req.body.description);
  const partNumber = req.body?.partNumber === undefined ? before.part_number : clean(req.body.partNumber);
  db.prepare("UPDATE items SET name = ?, description = ?, part_number = ?, updated_at = datetime('now') WHERE id = ?").run(name, description, partNumber, before.id);
  const after = db.prepare('SELECT * FROM items WHERE id = ?').get(before.id); audit(req.user.id, 'UPDATE', 'Item', before.item_id, before, after); res.json({ item: after });
});

itemsRouter.post('/:itemId/revisions', requireRole('Designer'), (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.itemId); if (!item) return res.status(404).json({ error: 'item not found' });
  const source = latestRevision(item.id); if (!source) return res.status(409).json({ error: 'item has no source revision' });
  const label = clean(req.body?.revision) || nextRevision(source.revision);
  try {
    const revision = transaction(() => {
      const created = db.prepare(`INSERT INTO item_revisions (item_id, revision, status, owner, part_category, class_name, cost, hardness, make_or_buy, material)
        VALUES (?, ?, 'In Work', ?, ?, ?, ?, ?, ?, ?)`).run(item.id, label, req.user.username, source.part_category, source.class_name, source.cost, source.hardness, source.make_or_buy, source.material);
      const id = Number(created.lastInsertRowid);
      db.prepare(`INSERT INTO bom_lines (parent_revision_id, child_revision_id, quantity, find_number)
        SELECT ?, child_revision_id, quantity, find_number FROM bom_lines WHERE parent_revision_id = ?`).run(id, source.id);
      let copiedDatasets=0,copiedFiles=0;if(req.body?.copyCadDatasets===true){const datasets=db.prepare("SELECT * FROM datasets WHERE item_revision_id=? AND kind='CAD Model'").all(source.id);for(const dataset of datasets){const createdDataset=db.prepare(`INSERT INTO datasets(item_revision_id,name,named_reference,kind,cad_role,relation_type,source_dataset_id) VALUES(?,?,?,?,?,?,?)`).run(id,dataset.name,dataset.named_reference,dataset.kind,dataset.cad_role,dataset.relation_type,dataset.id),newDatasetId=Number(createdDataset.lastInsertRowid);copiedDatasets++;for(const file of db.prepare('SELECT * FROM dataset_files WHERE dataset_id=? ORDER BY version').all(dataset.id)){const extension=path.extname(file.original_name).toLowerCase(),storedName=`${randomBytes(18).toString('hex')}${extension}`;copyFileSync(path.join(vaultPath,file.stored_name),path.join(vaultPath,storedName));db.prepare(`INSERT INTO dataset_files(dataset_id,version,original_name,stored_name,mime_type,size_bytes,sha256,uploaded_by) VALUES(?,?,?,?,?,?,?,?)`).run(newDatasetId,file.version,file.original_name,storedName,file.mime_type,file.size_bytes,file.sha256,req.user.id);copiedFiles++}}}const result = db.prepare('SELECT * FROM item_revisions WHERE id = ?').get(id); audit(req.user.id, 'REVISE', 'ItemRevision', id, source, {...result,deepCopy:{datasets:copiedDatasets,files:copiedFiles}}); return {...result,deepCopy:{datasets:copiedDatasets,files:copiedFiles}};
    });
    res.status(201).json({ revision });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'revision already exists' }); throw error; }
});

itemsRouter.patch('/:itemId/revisions/:revision/status', requireRole('Manager'), (req, res) => {
  const status = clean(req.body?.status); if (!allowedStatuses.has(status)) return res.status(400).json({ error: 'invalid lifecycle status' });
  const before = db.prepare(`SELECT r.* FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = ? AND r.revision = ?`).get(req.params.itemId, req.params.revision);
  if (!before) return res.status(404).json({ error: 'revision not found' });
  const permitted = { 'In Work':['In Review','Obsolete'], 'In Review':['In Work','Released'], Released:['Obsolete'], Obsolete:[] };
  if (!permitted[before.status]?.includes(status)) return res.status(409).json({ error: `cannot transition from ${before.status} to ${status}` });
  db.prepare("UPDATE item_revisions SET status = ?, release_status = ?, version = version + 1, date_modified = date('now') WHERE id = ?").run(status, status === 'Released' ? 'Released' : '', before.id);
  const after = db.prepare('SELECT * FROM item_revisions WHERE id = ?').get(before.id); audit(req.user.id, 'LIFECYCLE', 'ItemRevision', before.id, before, after); res.json({ revision: after });
});

itemsRouter.get('/:itemId/where-used', (req, res) => {
  const rows = db.prepare(`SELECT p.item_id, p.name, p.kind, pr.revision, pr.status, bl.quantity, bl.find_number
    FROM items child JOIN item_revisions cr ON cr.item_id = child.id JOIN bom_lines bl ON bl.child_revision_id = cr.id
    JOIN item_revisions pr ON pr.id = bl.parent_revision_id JOIN items p ON p.id = pr.item_id
    WHERE child.item_id = ? ORDER BY p.item_id, pr.revision`).all(req.params.itemId);
  res.json({ whereUsed: rows });
});

itemsRouter.post('/:itemId/revisions/:revision/bom', requireRole('Designer'), (req, res) => {
  const parent = db.prepare(`SELECT r.* FROM item_revisions r JOIN items i ON i.id=r.item_id WHERE i.item_id=? AND r.revision=?`).get(req.params.itemId, req.params.revision);
  const child = db.prepare(`SELECT r.*, i.item_id AS public_id FROM item_revisions r JOIN items i ON i.id=r.item_id WHERE i.item_id=? AND r.revision=?`).get(clean(req.body?.childItemId), clean(req.body?.childRevision));
  if (!parent || !child) return res.status(404).json({ error: 'parent or child revision not found' });
  if (parent.status === 'Released') return res.status(409).json({ error: 'released structures are immutable; create a revision first' });
  if (parent.id === child.id) return res.status(400).json({ error: 'a revision cannot contain itself' });
  const quantity = Number(req.body?.quantity ?? 1); if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  const created = db.prepare('INSERT INTO bom_lines (parent_revision_id, child_revision_id, quantity, find_number) VALUES (?, ?, ?, ?)').run(parent.id, child.id, quantity, clean(req.body?.findNumber));
  const line = { id:Number(created.lastInsertRowid), parent_revision_id:parent.id, child_revision_id:child.id, quantity, find_number:clean(req.body?.findNumber) };
  audit(req.user.id, 'ADD', 'BOMLine', line.id, null, line); res.status(201).json({ line });
});

itemsRouter.patch('/:itemId/revisions/:revision/bom/:lineId', requireRole('Designer'), (req, res) => {
  const before = db.prepare(`SELECT bl.*, r.status FROM bom_lines bl JOIN item_revisions r ON r.id=bl.parent_revision_id JOIN items i ON i.id=r.item_id WHERE bl.id=? AND i.item_id=? AND r.revision=?`).get(req.params.lineId, req.params.itemId, req.params.revision);
  if (!before) return res.status(404).json({ error: 'BOM line not found' }); if (before.status === 'Released') return res.status(409).json({ error: 'released structures are immutable' });
  const quantity = req.body?.quantity === undefined ? before.quantity : Number(req.body.quantity); if (!(quantity > 0)) return res.status(400).json({ error: 'quantity must be greater than zero' });
  const findNumber = req.body?.findNumber === undefined ? before.find_number : clean(req.body.findNumber);
  db.prepare('UPDATE bom_lines SET quantity=?, find_number=? WHERE id=?').run(quantity, findNumber, before.id); const after={...before,quantity,find_number:findNumber}; audit(req.user.id,'UPDATE','BOMLine',before.id,before,after); res.json({line:after});
});

itemsRouter.delete('/:itemId/revisions/:revision/bom/:lineId', requireRole('Designer'), (req, res) => {
  const line = db.prepare(`SELECT bl.*, r.status FROM bom_lines bl JOIN item_revisions r ON r.id=bl.parent_revision_id JOIN items i ON i.id=r.item_id WHERE bl.id=? AND i.item_id=? AND r.revision=?`).get(req.params.lineId, req.params.itemId, req.params.revision);
  if (!line) return res.status(404).json({ error: 'BOM line not found' }); if (line.status === 'Released') return res.status(409).json({ error: 'released structures are immutable' });
  db.prepare('DELETE FROM bom_lines WHERE id=?').run(line.id); audit(req.user.id,'REMOVE','BOMLine',line.id,line,null); res.status(204).end();
});
