import express, { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const vaultPath = process.env.TCX_VAULT_PATH || path.join(__dirname, '..', '..', 'data', 'vault');
mkdirSync(vaultPath, { recursive: true });
export const datasetsRouter = Router();
datasetsRouter.use(requireAuth);

const MAX_SIZE = 25 * 1024 * 1024;
const allowedExtensions = new Set(['.pdf','.txt','.md','.csv','.json','.png','.jpg','.jpeg','.webp','.stl','.3mf','.obj','.glb','.gltf','.step','.stp','.iges','.igs','.jt','.prt','.asm','.zip']);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const safeName = (value) => path.basename(clean(value)).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 180);
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const revision = (itemId, rev) => db.prepare(`SELECT r.*, i.item_id AS public_item_id, i.name AS item_name
  FROM item_revisions r JOIN items i ON i.id=r.item_id WHERE i.item_id=? AND r.revision=?`).get(itemId, rev);
const dataset = (id) => db.prepare(`SELECT d.*, r.revision, r.status, r.reserved_by, i.item_id, i.name AS item_name
  FROM datasets d JOIN item_revisions r ON r.id=d.item_revision_id JOIN items i ON i.id=r.item_id WHERE d.id=?`).get(id);
const fileRecord = (id) => db.prepare(`SELECT f.*, d.name AS dataset_name, d.kind, i.item_id, r.revision
  FROM dataset_files f JOIN datasets d ON d.id=f.dataset_id JOIN item_revisions r ON r.id=d.item_revision_id
  JOIN items i ON i.id=r.item_id WHERE f.id=?`).get(id);
function filesForDataset(id) { return db.prepare(`SELECT f.id, f.version, f.original_name, f.mime_type, f.size_bytes, f.sha256, f.created_at,
  u.display_name AS uploaded_by FROM dataset_files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.dataset_id=? ORDER BY f.version DESC`).all(id); }
const denied = (req, datasetId, permission) => hasObjectAccess(req.user, 'Dataset', datasetId, permission) === false;
const reservationConflict=(revision,user)=>revision.reserved_by&&revision.reserved_by!==user.id;
function validateUpload(req, res) {
  const name = safeName(req.get('x-file-name')); const body = req.body;
  if (!name) { res.status(400).json({error:'x-file-name header is required'}); return null; }
  if (!allowedExtensions.has(path.extname(name).toLowerCase())) { res.status(415).json({error:'file type is not allowed'}); return null; }
  if (!Buffer.isBuffer(body) || body.length === 0) { res.status(400).json({error:'file body is required'}); return null; }
  if (body.length > MAX_SIZE) { res.status(413).json({error:'file exceeds the 25 MB limit'}); return null; }
  return {name, body, mimeType:clean(req.get('content-type')) || 'application/octet-stream', hash:sha256(body)};
}
function storeFile(datasetId, upload, userId) {
  const current = db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM dataset_files WHERE dataset_id=?').get(datasetId).version;
  const version = current + 1; const storedName = `${randomBytes(18).toString('hex')}${path.extname(upload.name).toLowerCase()}`;
  const target = path.join(vaultPath, storedName); writeFileSync(target, upload.body, {flag:'wx',mode:0o600});
  try {
    const result = db.prepare(`INSERT INTO dataset_files (dataset_id,version,original_name,stored_name,mime_type,size_bytes,sha256,uploaded_by)
      VALUES (?,?,?,?,?,?,?,?)`).run(datasetId,version,upload.name,storedName,upload.mimeType,upload.body.length,upload.hash,userId);
    db.prepare('UPDATE datasets SET named_reference=? WHERE id=?').run(upload.name,datasetId);
    return db.prepare('SELECT * FROM dataset_files WHERE id=?').get(result.lastInsertRowid);
  } catch(error) { unlinkSync(target); throw error; }
}

datasetsRouter.get('/items/:itemId/revisions/:revision/datasets', (req,res) => {
  const rev=revision(req.params.itemId,req.params.revision); if(!rev)return res.status(404).json({error:'revision not found'});
  const datasets=db.prepare('SELECT * FROM datasets WHERE item_revision_id=? ORDER BY id DESC').all(rev.id).filter(d=>!denied(req,d.id,'Read')).map(d=>({...d,files:filesForDataset(d.id)}));
  res.json({datasets});
});

datasetsRouter.post('/items/:itemId/revisions/:revision/datasets', requireRole('Designer'), express.raw({type:()=>true,limit:'25mb'}), (req,res) => {
  const rev=revision(req.params.itemId,req.params.revision); if(!rev)return res.status(404).json({error:'revision not found'});
  if(rev.status==='Released')return res.status(409).json({error:'released revisions are immutable; create a revision first'});if(reservationConflict(rev,req.user))return res.status(409).json({error:'revision is reserved by another user'});
  const upload=validateUpload(req,res); if(!upload)return;
  const datasetName=clean(req.get('x-dataset-name'))||path.parse(upload.name).name; const kind=clean(req.get('x-dataset-kind'))||'Document';const extension=path.extname(upload.name).toLowerCase();const cadRole=clean(req.get('x-cad-role'))||(kind==='CAD Model'&&['.glb','.gltf','.jt'].includes(extension)?'Visualization':kind==='CAD Model'?'Authoring':'General');const relationType=clean(req.get('x-relation-type'))||(cadRole==='Visualization'?'IMAN_Rendering':'IMAN_specification');
  const duplicate=db.prepare('SELECT id,dataset_id,version FROM dataset_files WHERE sha256=? LIMIT 1').get(upload.hash);
  const created=db.prepare('INSERT INTO datasets (item_revision_id,name,named_reference,kind,cad_role,relation_type) VALUES (?,?,?,?,?,?)').run(rev.id,datasetName,upload.name,kind,cadRole,relationType);
  const datasetId=Number(created.lastInsertRowid);
  try { const file=storeFile(datasetId,upload,req.user.id); audit(req.user.id,'CREATE','Dataset',datasetId,null,{datasetId,name:datasetName,kind,fileId:file.id,sha256:file.sha256}); res.status(201).json({dataset:{...dataset(datasetId),files:filesForDataset(datasetId)},duplicateOf:duplicate||null}); }
  catch(error){db.prepare('DELETE FROM datasets WHERE id=?').run(datasetId);throw error;}
});

datasetsRouter.get('/datasets/:datasetId', (req,res) => {
  const record=dataset(req.params.datasetId); if(!record)return res.status(404).json({error:'dataset not found'}); if(denied(req,record.id,'Read'))return res.status(403).json({error:'insufficient permission (Dataset Read)'}); res.json({dataset:{...record,files:filesForDataset(record.id)}});
});

datasetsRouter.patch('/datasets/:datasetId', requireRole('Designer'), (req,res) => {
  const before=dataset(req.params.datasetId); if(!before)return res.status(404).json({error:'dataset not found'}); if(denied(req,before.id,'Modify'))return res.status(403).json({error:'insufficient permission (Dataset Modify)'}); if(before.status==='Released')return res.status(409).json({error:'released revisions are immutable'});if(reservationConflict(before,req.user))return res.status(409).json({error:'revision is reserved by another user'});
  const name=clean(req.body?.name)||before.name; const kind=clean(req.body?.kind)||before.kind;const cadRole=clean(req.body?.cadRole)||before.cad_role;const relationType=clean(req.body?.relationType)||before.relation_type;db.prepare('UPDATE datasets SET name=?,kind=?,cad_role=?,relation_type=? WHERE id=?').run(name,kind,cadRole,relationType,before.id);
  const after=dataset(before.id);audit(req.user.id,'UPDATE','Dataset',before.id,before,after);res.json({dataset:{...after,files:filesForDataset(after.id)}});
});

datasetsRouter.post('/datasets/:datasetId/files', requireRole('Designer'), express.raw({type:()=>true,limit:'25mb'}), (req,res) => {
  const record=dataset(req.params.datasetId);if(!record)return res.status(404).json({error:'dataset not found'});if(denied(req,record.id,'Modify'))return res.status(403).json({error:'insufficient permission (Dataset Modify)'});if(record.status==='Released')return res.status(409).json({error:'released revisions are immutable'});if(reservationConflict(record,req.user))return res.status(409).json({error:'revision is reserved by another user'});
  const upload=validateUpload(req,res);if(!upload)return;const duplicate=db.prepare('SELECT id,dataset_id,version FROM dataset_files WHERE sha256=? LIMIT 1').get(upload.hash);
  const file=storeFile(record.id,upload,req.user.id);audit(req.user.id,'VERSION','Dataset',record.id,null,{fileId:file.id,version:file.version,sha256:file.sha256});res.status(201).json({file,duplicateOf:duplicate||null});
});

datasetsRouter.get('/dataset-files/:fileId/download', (req,res) => {
  const file=fileRecord(req.params.fileId);if(!file)return res.status(404).json({error:'file not found'});if(denied(req,file.dataset_id,'Read'))return res.status(403).json({error:'insufficient permission (Dataset Read)'});const target=path.join(vaultPath,file.stored_name);if(!existsSync(target))return res.status(410).json({error:'vault file is missing'});
  res.download(target,file.original_name);
});

datasetsRouter.get('/dataset-files/:fileId/preview', (req,res) => {
  const file=fileRecord(req.params.fileId);if(!file)return res.status(404).json({error:'file not found'});if(denied(req,file.dataset_id,'Read'))return res.status(403).json({error:'insufficient permission (Dataset Read)'});const target=path.join(vaultPath,file.stored_name);if(!existsSync(target))return res.status(410).json({error:'vault file is missing'});
  const previewable=file.mime_type.startsWith('image/')||file.mime_type.startsWith('text/')||file.mime_type==='application/pdf';if(!previewable)return res.status(415).json({error:'this file type cannot be previewed in the browser'});
  res.setHeader('Content-Type',file.mime_type);res.setHeader('Content-Disposition',`inline; filename="${file.original_name.replace(/["\\]/g,'_')}"`);res.sendFile(target);
});

datasetsRouter.delete('/datasets/:datasetId', requireRole('Designer'), (req,res) => {
  const record=dataset(req.params.datasetId);if(!record)return res.status(404).json({error:'dataset not found'});if(denied(req,record.id,'Delete'))return res.status(403).json({error:'insufficient permission (Dataset Delete)'});if(record.status==='Released')return res.status(409).json({error:'released revisions are immutable'});if(reservationConflict(record,req.user))return res.status(409).json({error:'revision is reserved by another user'});
  const files=db.prepare('SELECT * FROM dataset_files WHERE dataset_id=?').all(record.id);db.prepare('DELETE FROM datasets WHERE id=?').run(record.id);for(const file of files){const target=path.join(vaultPath,file.stored_name);if(existsSync(target))unlinkSync(target);}
  audit(req.user.id,'DELETE','Dataset',record.id,record,null);res.status(204).end();
});
