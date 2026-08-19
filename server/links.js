import { db } from './db.js';

export function describeTarget(type, id) {
  if (type === 'Requirement') return db.prepare('SELECT req_id AS label, title AS detail FROM requirements WHERE id = ?').get(id);
  if (type === 'Item') return db.prepare(`SELECT i.item_id AS label, i.name || ' / ' || r.revision AS detail FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE r.id = ?`).get(id);
  if (type === 'Dataset') return db.prepare('SELECT name AS label, kind AS detail FROM datasets WHERE id = ?').get(id);
  if (type === 'Change') return db.prepare('SELECT change_id AS label, title AS detail FROM changes WHERE id = ?').get(id);
  if (type === 'Quality') return db.prepare('SELECT quality_id AS label, title AS detail FROM quality_records WHERE id = ?').get(id);
  if (type === 'FMEA') return db.prepare('SELECT fmea_id AS label, title AS detail FROM fmea_analyses WHERE id = ?').get(id);
  if (type === 'Compliance') return db.prepare('SELECT compliance_id AS label, title AS detail FROM compliance_records WHERE id = ?').get(id);
  if (type === 'Verification') return db.prepare(`SELECT method AS label, status AS detail FROM verification_records WHERE id = ?`).get(id);
  if (type === 'Project') return db.prepare('SELECT project_id AS label, name AS detail FROM projects WHERE id = ?').get(id);
  if (type === 'Supplier') return db.prepare('SELECT supplier_id AS label, name AS detail FROM suppliers WHERE id = ?').get(id);
  if (type === 'SupplierPart') return db.prepare(`SELECT sp.supplier_part_number AS label, s.name || ' -> ' || i.item_id AS detail
    FROM supplier_parts sp JOIN suppliers s ON s.id = sp.supplier_id JOIN items i ON i.id = sp.item_id WHERE sp.id = ?`).get(id);
  return null;
}

/** Resolves a link target's numeric id from a request body using the natural identifier for that type. */
export function resolveTarget(targetType, body) {
  if (targetType === 'Requirement') { const r = db.prepare('SELECT id FROM requirements WHERE id = ? OR req_id = ?').get(body.targetReqId ?? 0, body.targetReqId ?? ''); return r ? r.id : null; }
  if (targetType === 'Item') { const rev = db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = ? AND r.revision = ?`).get(body.itemId, body.revision); return rev ? rev.id : null; }
  if (targetType === 'Dataset') { const d = db.prepare('SELECT id FROM datasets WHERE id = ?').get(Number(body.datasetId) || 0); return d ? d.id : null; }
  if (targetType === 'Change') { const c = db.prepare('SELECT id FROM changes WHERE id = ? OR change_id = ?').get(body.changeId ?? 0, body.changeId ?? ''); return c ? c.id : null; }
  if (targetType === 'Quality') { const q = db.prepare('SELECT id FROM quality_records WHERE id = ? OR quality_id = ?').get(body.qualityId ?? 0, body.qualityId ?? ''); return q ? q.id : null; }
  if (targetType === 'FMEA') { const f = db.prepare('SELECT id FROM fmea_analyses WHERE id = ? OR fmea_id = ?').get(body.fmeaId ?? 0, body.fmeaId ?? ''); return f ? f.id : null; }
  if (targetType === 'Compliance') { const c = db.prepare('SELECT id FROM compliance_records WHERE id = ? OR compliance_id = ?').get(body.complianceId ?? 0, body.complianceId ?? ''); return c ? c.id : null; }
  if (targetType === 'Verification') { const v = db.prepare('SELECT id FROM verification_records WHERE id = ?').get(Number(body.verificationId) || 0); return v ? v.id : null; }
  if (targetType === 'Project') { const p = db.prepare('SELECT id FROM projects WHERE id = ? OR project_id = ?').get(body.projectId ?? 0, body.projectId ?? ''); return p ? p.id : null; }
  if (targetType === 'Supplier') { const s = db.prepare('SELECT id FROM suppliers WHERE id = ? OR supplier_id = ?').get(body.supplierId ?? 0, body.supplierId ?? ''); return s ? s.id : null; }
  if (targetType === 'SupplierPart') { const sp = db.prepare('SELECT id FROM supplier_parts WHERE id = ?').get(Number(body.supplierPartId) || 0); return sp ? sp.id : null; }
  return null;
}

export function outgoingLinks(sourceType, sourceId) {
  return db.prepare('SELECT * FROM object_links WHERE source_type = ? AND source_id = ? ORDER BY id').all(sourceType, sourceId)
    .map((link) => ({ ...link, target: describeTarget(link.target_type, link.target_id) }));
}

export function incomingLinks(targetType, targetId) {
  return db.prepare('SELECT * FROM object_links WHERE target_type = ? AND target_id = ? ORDER BY id').all(targetType, targetId)
    .map((link) => ({ ...link, source: describeTarget(link.source_type, link.source_id) }));
}
