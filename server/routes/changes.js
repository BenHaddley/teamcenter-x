import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';
import { hasObjectAccess } from '../acl.js';

export const changesRouter = Router();
changesRouter.use(requireAuth);
const clean=value=>typeof value==='string'?value.trim():'';
const types=new Set(['Problem Report','Change Request','Change Notice']);
const priorities=new Set(['Low','Medium','High','Critical']);
const nextRevision=current=>/^[A-Y]$/.test(current)?String.fromCharCode(current.charCodeAt(0)+1):`${current}.1`;
const comparedFields=['revision','status','material','cost','hardness','make_or_buy','part_category','class_name'];
function transaction(work){db.exec('BEGIN IMMEDIATE');try{const result=work();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}}
function getChange(id){return db.prepare(`SELECT c.*,o.display_name AS owner_name,u.display_name AS created_by_name FROM changes c LEFT JOIN users o ON o.id=c.owner_id LEFT JOIN users u ON u.id=c.created_by WHERE c.id=? OR c.change_id=?`).get(id,id)}
function related(id){return db.prepare(`SELECT ci.id AS relation_id,ci.relation_type,ci.disposition,ci.implementation_status,ci.new_revision_id,ci.implemented_at,i.item_id,i.name,i.kind,r.id AS revision_id,r.revision,r.status,r.material FROM change_items ci JOIN item_revisions r ON r.id=ci.item_revision_id JOIN items i ON i.id=r.item_id WHERE ci.change_id=? ORDER BY ci.relation_type,i.item_id`).all(id)}
function detail(change){return{...change,items:related(change.id),reviews:db.prepare(`SELECT cr.*,u.display_name AS assignee_name FROM change_reviews cr LEFT JOIN users u ON u.id=cr.assignee_id WHERE cr.change_id=? ORDER BY cr.sequence`).all(change.id),history:db.prepare(`SELECT a.*,u.display_name AS user_name FROM audit_events a LEFT JOIN users u ON u.id=a.user_id WHERE a.entity_type='Change' AND a.entity_id=? ORDER BY a.id DESC`).all(String(change.id))}}

changesRouter.get('/',(req,res)=>{const status=clean(req.query.status),type=clean(req.query.type),q=clean(req.query.q);const clauses=[],params=[];if(status){clauses.push('c.status=?');params.push(status)}if(type){clauses.push('c.type=?');params.push(type)}if(q){clauses.push('(c.change_id LIKE ? OR c.title LIKE ? OR c.description LIKE ?)');params.push(`%${q}%`,`%${q}%`,`%${q}%`)}const where=clauses.length?`WHERE ${clauses.join(' AND ')}`:'';const changes=db.prepare(`SELECT c.*,u.display_name AS owner_name,(SELECT COUNT(*) FROM change_items ci WHERE ci.change_id=c.id) AS item_count FROM changes c LEFT JOIN users u ON u.id=c.owner_id ${where} ORDER BY c.updated_at DESC,c.id DESC`).all(...params);res.json({changes})});

changesRouter.get('/reviews/inbox',(req,res)=>{const reviews=db.prepare(`SELECT cr.*,c.change_id AS public_id,c.title,c.type,c.priority,u.display_name AS owner_name FROM change_reviews cr JOIN changes c ON c.id=cr.change_id LEFT JOIN users u ON u.id=c.owner_id WHERE cr.status='Open' AND (cr.assignee_id=? OR (cr.assignee_id IS NULL AND cr.role=?)) ORDER BY cr.id`).all(req.user.id,req.user.role);res.json({reviews})});

changesRouter.post('/',requireRole('Designer'),(req,res)=>{const type=clean(req.body?.type)||'Change Request',title=clean(req.body?.title),priority=clean(req.body?.priority)||'Medium';if(!types.has(type))return res.status(400).json({error:'invalid change type'});if(!title)return res.status(400).json({error:'title is required'});if(!priorities.has(priority))return res.status(400).json({error:'invalid priority'});const created=db.prepare(`INSERT INTO changes (type,title,description,reason,priority,owner_id,created_by) VALUES (?,?,?,?,?,?,?)`).run(type,title,clean(req.body.description),clean(req.body.reason),priority,req.user.id,req.user.id);const id=Number(created.lastInsertRowid),prefix=type==='Problem Report'?'PR':type==='Change Notice'?'CN':'CR',publicId=`${prefix}-${String(id).padStart(5,'0')}`;db.prepare('UPDATE changes SET change_id=? WHERE id=?').run(publicId,id);const change=getChange(id);audit(req.user.id,'CREATE','Change',id,null,change);res.status(201).json({change:detail(change)})});

changesRouter.get('/:changeId',(req,res)=>{const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});res.json({change:detail(change)})});

changesRouter.patch('/:changeId',requireRole('Designer'),(req,res)=>{const before=getChange(req.params.changeId);if(!before)return res.status(404).json({error:'change not found'});if(hasObjectAccess(req.user,'Change',before.id,'Modify')===false)return res.status(403).json({error:'insufficient permission (Change Modify)'});if(!['Draft','Open'].includes(before.status))return res.status(409).json({error:'only Draft or Open changes can be edited'});const title=clean(req.body?.title)||before.title,priority=clean(req.body?.priority)||before.priority;if(!priorities.has(priority))return res.status(400).json({error:'invalid priority'});db.prepare("UPDATE changes SET title=?,description=?,reason=?,priority=?,updated_at=datetime('now') WHERE id=?").run(title,req.body?.description===undefined?before.description:clean(req.body.description),req.body?.reason===undefined?before.reason:clean(req.body.reason),priority,before.id);const after=getChange(before.id);audit(req.user.id,'UPDATE','Change',before.id,before,after);res.json({change:detail(after)})});

changesRouter.post('/:changeId/items',requireRole('Designer'),(req,res)=>{const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});if(!['Draft','Open'].includes(change.status))return res.status(409).json({error:'change items are locked'});const relationType=clean(req.body?.relationType);if(!['Affected','Solution'].includes(relationType))return res.status(400).json({error:'relationType must be Affected or Solution'});const rev=db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id=r.item_id WHERE i.item_id=? AND r.revision=?`).get(clean(req.body?.itemId),clean(req.body?.revision));if(!rev)return res.status(404).json({error:'item revision not found'});try{const result=db.prepare('INSERT INTO change_items (change_id,item_revision_id,relation_type,disposition) VALUES (?,?,?,?)').run(change.id,rev.id,relationType,clean(req.body?.disposition));audit(req.user.id,'ADD_ITEM','Change',change.id,null,{relationId:Number(result.lastInsertRowid),relationType,itemRevisionId:rev.id});res.status(201).json({change:detail(getChange(change.id))})}catch(error){if(error.message.includes('UNIQUE'))return res.status(409).json({error:'revision is already related in that role'});throw error}});

changesRouter.delete('/:changeId/items/:relationId',requireRole('Designer'),(req,res)=>{const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});if(!['Draft','Open'].includes(change.status))return res.status(409).json({error:'change items are locked'});const row=db.prepare('SELECT * FROM change_items WHERE id=? AND change_id=?').get(req.params.relationId,change.id);if(!row)return res.status(404).json({error:'change relation not found'});db.prepare('DELETE FROM change_items WHERE id=?').run(row.id);audit(req.user.id,'REMOVE_ITEM','Change',change.id,row,null);res.status(204).end()});

changesRouter.get('/:changeId/impact',(req,res)=>{const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});const affected=related(change.id).filter(x=>x.relation_type==='Affected'),nodes=new Map(),edges=[];for(const item of affected){nodes.set(item.revision_id,{itemId:item.item_id,name:item.name,revision:item.revision,kind:item.kind,relationship:'Affected'});const children=db.prepare(`SELECT i.item_id,i.name,i.kind,r.id AS revision_id,r.revision FROM bom_lines bl JOIN item_revisions r ON r.id=bl.child_revision_id JOIN items i ON i.id=r.item_id WHERE bl.parent_revision_id=?`).all(item.revision_id);for(const child of children){nodes.set(child.revision_id,{itemId:child.item_id,name:child.name,revision:child.revision,kind:child.kind,relationship:'Child'});edges.push({from:item.revision_id,to:child.revision_id,type:'contains'})}const parents=db.prepare(`SELECT i.item_id,i.name,i.kind,r.id AS revision_id,r.revision FROM bom_lines bl JOIN item_revisions r ON r.id=bl.parent_revision_id JOIN items i ON i.id=r.item_id WHERE bl.child_revision_id=?`).all(item.revision_id);for(const parent of parents){nodes.set(parent.revision_id,{itemId:parent.item_id,name:parent.name,revision:parent.revision,kind:parent.kind,relationship:'Where Used'});edges.push({from:parent.revision_id,to:item.revision_id,type:'contains'})}}res.json({impact:{nodes:[...nodes.values()],edges,summary:{affected:affected.length,related:nodes.size-affected.length}}})});

changesRouter.post('/:changeId/submit',requireRole('Designer'),(req,res)=>{const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});if(!['Draft','Open'].includes(change.status))return res.status(409).json({error:'change cannot be submitted from its current status'});if(!related(change.id).some(x=>x.relation_type==='Affected'))return res.status(409).json({error:'add at least one affected revision before submission'});transaction(()=>{db.prepare("UPDATE changes SET status='In Review',updated_at=datetime('now') WHERE id=?").run(change.id);const insert=db.prepare('INSERT INTO change_reviews (change_id,sequence,name,role,assignee_id,status) VALUES (?,?,?,?,?,?)');for(const [sequence,name,role] of [[1,'Engineering Review','Engineer'],[2,'Quality Approval','Manager']]){const assignee=db.prepare('SELECT id FROM users WHERE role=? ORDER BY id LIMIT 1').get(role)?.id||null;insert.run(change.id,sequence,name,role,assignee,sequence===1?'Open':'Pending')}audit(req.user.id,'SUBMIT','Change',change.id,change,{status:'In Review'})});res.json({change:detail(getChange(change.id))})});

changesRouter.post('/reviews/:reviewId/decision',(req,res)=>{const decision=clean(req.body?.decision).toLowerCase(),comment=clean(req.body?.comment);if(!['approve','reject','rework'].includes(decision))return res.status(400).json({error:'invalid decision'});const review=db.prepare(`SELECT cr.*,c.status AS change_status FROM change_reviews cr JOIN changes c ON c.id=cr.change_id WHERE cr.id=?`).get(req.params.reviewId);if(!review)return res.status(404).json({error:'review not found'});if(review.status!=='Open')return res.status(409).json({error:'review is not open'});if(review.assignee_id!==req.user.id&&review.role!==req.user.role)return res.status(403).json({error:'review is assigned to another user or role'});const status=transaction(()=>{db.prepare("UPDATE change_reviews SET status='Completed',decision=?,comment=?,assignee_id=?,decided_at=datetime('now') WHERE id=?").run(decision,comment,req.user.id,review.id);let changeStatus;if(decision==='approve'){const next=db.prepare("SELECT * FROM change_reviews WHERE change_id=? AND status='Pending' ORDER BY sequence LIMIT 1").get(review.change_id);if(next){db.prepare("UPDATE change_reviews SET status='Open' WHERE id=?").run(next.id);changeStatus='In Review'}else{changeStatus='Approved';db.prepare("UPDATE changes SET status='Approved',updated_at=datetime('now'),completed_at=datetime('now') WHERE id=?").run(review.change_id)}}else{changeStatus=decision==='rework'?'Open':'Rejected';db.prepare("UPDATE changes SET status=?,updated_at=datetime('now'),completed_at=CASE WHEN ?='Rejected' THEN datetime('now') ELSE NULL END WHERE id=?").run(changeStatus,changeStatus,review.change_id);db.prepare("UPDATE change_reviews SET status='Cancelled' WHERE change_id=? AND status='Pending'").run(review.change_id)}audit(req.user.id,decision.toUpperCase(),'Change',review.change_id,null,{reviewId:review.id,comment,status:changeStatus});return changeStatus});res.json({status,change:detail(getChange(review.change_id))})});

changesRouter.post('/:changeId/items/:relationId/implement',requireRole('Designer'),(req,res)=>{
  const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});
  if(!['Approved','Implementing'].includes(change.status))return res.status(409).json({error:'change must be Approved before implementation can begin'});
  const row=db.prepare('SELECT * FROM change_items WHERE id=? AND change_id=?').get(req.params.relationId,change.id);
  if(!row)return res.status(404).json({error:'change relation not found'});
  if(row.implementation_status==='Done')return res.status(409).json({error:'this relation is already implemented'});
  const before=db.prepare('SELECT * FROM item_revisions WHERE id=?').get(row.item_revision_id);
  const updates=req.body?.updates||{};
  const result=transaction(()=>{
    let newRevisionId=null;
    if(row.relation_type==='Affected'){
      const label=nextRevision(before.revision);
      const created=db.prepare(`INSERT INTO item_revisions (item_id,revision,status,release_status,owner,part_category,class_name,cost,hardness,make_or_buy,material)
        VALUES (?,?,'In Work','',?,?,?,?,?,?,?)`).run(before.item_id,label,req.user.username,
        clean(updates.partCategory)||before.part_category,clean(updates.className)||before.class_name,clean(updates.cost)||before.cost,
        clean(updates.hardness)||before.hardness,clean(updates.makeOrBuy)||before.make_or_buy,clean(updates.material)||before.material);
      newRevisionId=Number(created.lastInsertRowid);
      const bom=db.prepare('SELECT * FROM bom_lines WHERE parent_revision_id=?').all(before.id);
      const insertBom=db.prepare('INSERT INTO bom_lines (parent_revision_id,child_revision_id,quantity,find_number) VALUES (?,?,?,?)');
      for(const line of bom)insertBom.run(newRevisionId,line.child_revision_id,line.quantity,line.find_number);
    }
    db.prepare("UPDATE change_items SET implementation_status='Done',new_revision_id=?,implemented_at=datetime('now') WHERE id=?").run(newRevisionId,row.id);
    if(change.status==='Approved')db.prepare("UPDATE changes SET status='Implementing',updated_at=datetime('now') WHERE id=?").run(change.id);
    return newRevisionId;
  });
  audit(req.user.id,'IMPLEMENT','Change',change.id,row,{relationId:row.id,newRevisionId:result});
  res.json({change:detail(getChange(change.id))});
});

changesRouter.get('/:changeId/compare',(req,res)=>{
  const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});
  const rows=db.prepare(`SELECT ci.*,i.item_id,i.name FROM change_items ci JOIN item_revisions r ON r.id=ci.item_revision_id JOIN items i ON i.id=r.item_id WHERE ci.change_id=? AND ci.new_revision_id IS NOT NULL`).all(change.id);
  const comparisons=rows.map(row=>{
    const before=db.prepare('SELECT * FROM item_revisions WHERE id=?').get(row.item_revision_id);
    const after=db.prepare('SELECT * FROM item_revisions WHERE id=?').get(row.new_revision_id);
    const changedFields=comparedFields.filter(f=>String(before[f])!==String(after[f]));
    return{itemId:row.item_id,name:row.name,before:{revision:before.revision,status:before.status,material:before.material,cost:before.cost,hardness:before.hardness,make_or_buy:before.make_or_buy},
      after:{revision:after.revision,status:after.status,material:after.material,cost:after.cost,hardness:after.hardness,make_or_buy:after.make_or_buy},changedFields};
  });
  res.json({comparisons});
});

changesRouter.post('/:changeId/close',requireRole('Manager'),(req,res)=>{
  const change=getChange(req.params.changeId);if(!change)return res.status(404).json({error:'change not found'});
  if(change.status!=='Implementing')return res.status(409).json({error:'change must be Implementing before it can be closed'});
  const items=related(change.id);
  const pending=items.filter(i=>i.implementation_status!=='Done');
  if(pending.length)return res.status(409).json({error:`${pending.length} related item(s) are not yet implemented`,pending:pending.map(p=>({itemId:p.item_id,relation:p.relation_type}))});
  db.prepare("UPDATE changes SET status='Closed',closed_by=?,closed_at=datetime('now'),updated_at=datetime('now') WHERE id=?").run(req.user.id,change.id);
  audit(req.user.id,'CLOSE','Change',change.id,change,{status:'Closed'});
  res.json({change:detail(getChange(change.id))});
});
