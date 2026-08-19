import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole, roleRank } from '../auth.js';
import { audit } from '../audit.js';

export const workflowsRouter = Router();
workflowsRouter.use(requireAuth);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
function transaction(work){db.exec('BEGIN IMMEDIATE');try{const result=work();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}}
function taskDetail(id){const task=db.prepare(`SELECT wt.*, wi.status AS workflow_status, wi.item_revision_id, ws.name AS step_name,
  ws.role AS required_role, i.item_id, i.name AS item_name, r.revision, r.status AS revision_status,
  u.display_name AS assignee_name, c.display_name AS started_by_name, tpl.name AS template_name
  FROM workflow_tasks wt JOIN workflow_instances wi ON wi.id=wt.instance_id
  JOIN workflow_steps ws ON ws.template_id=wi.template_id AND ws.step_order=wt.step_order
  JOIN workflow_templates tpl ON tpl.id=wi.template_id JOIN item_revisions r ON r.id=wi.item_revision_id
  JOIN items i ON i.id=r.item_id LEFT JOIN users u ON u.id=wt.assignee_id LEFT JOIN users c ON c.id=wi.started_by
  WHERE wt.id=?`).get(id);return task?{...task,due_status:dueStatus(task)}:task}
function eligible(task,user){return task.assignee_id===user.id||(!task.assignee_id&&task.role===user.role)}
function dueStatus(task){
  if(!task.due_date)return null;
  const today=new Date().toISOString().slice(0,10);
  if(['Completed','Cancelled'].includes(task.status))return task.decided_at&&task.decided_at.slice(0,10)>task.due_date?'Completed Late':null;
  if(task.due_date<today)return 'Overdue';
  if(task.due_date===today)return 'Due Today';
  return 'Upcoming';
}
function activateStep(instance,stepOrder){
  const step=db.prepare('SELECT * FROM workflow_steps WHERE template_id=? AND step_order=?').get(instance.template_id,stepOrder);
  if(!step)return null;
  const assignee=step.name==='Rework Notice'?instance.started_by:(db.prepare('SELECT id FROM users WHERE role=? ORDER BY id LIMIT 1').get(step.role)?.id||null);
  db.prepare("UPDATE workflow_tasks SET status='Open',assignee_id=?,comment='',decided_at=NULL WHERE instance_id=? AND step_order=?").run(assignee,instance.id,stepOrder);
  db.prepare('UPDATE workflow_instances SET current_step=? WHERE id=?').run(stepOrder,instance.id);
  return db.prepare('SELECT id FROM workflow_tasks WHERE instance_id=? AND step_order=?').get(instance.id,stepOrder)?.id;
}
function endInstance(instance,status,taskId){
  db.prepare("UPDATE workflow_instances SET status=?,completed_at=datetime('now') WHERE id=?").run(status,instance.id);
  db.prepare("UPDATE workflow_tasks SET status='Cancelled' WHERE instance_id=? AND status IN ('Pending','Open') AND id<>?").run(instance.id,taskId||0);
  if(status==='Completed')db.prepare("UPDATE item_revisions SET status='Released',release_status='Released',version=version+1,date_modified=date('now') WHERE id=?").run(instance.item_revision_id);
  else db.prepare("UPDATE item_revisions SET status='In Work',release_status='',version=version+1,date_modified=date('now') WHERE id=?").run(instance.item_revision_id);
}

workflowsRouter.get('/templates',(req,res)=>{const templates=db.prepare('SELECT * FROM workflow_templates ORDER BY name').all().map(t=>({...t,steps:db.prepare('SELECT * FROM workflow_steps WHERE template_id=? ORDER BY step_order').all(t.id)}));res.json({templates})});

workflowsRouter.post('/instances',requireRole('Designer'),(req,res)=>{
  const itemId=clean(req.body?.itemId),revision=clean(req.body?.revision);const templateId=Number(req.body?.templateId)||db.prepare('SELECT id FROM workflow_templates ORDER BY id LIMIT 1').get()?.id;
  const target=db.prepare(`SELECT r.*,i.item_id AS public_id FROM item_revisions r JOIN items i ON i.id=r.item_id WHERE i.item_id=? AND r.revision=?`).get(itemId,revision);
  if(!target)return res.status(404).json({error:'target revision not found'});if(target.status!=='In Work')return res.status(409).json({error:'only In Work revisions can enter workflow'});
  const template=db.prepare('SELECT * FROM workflow_templates WHERE id=?').get(templateId);if(!template)return res.status(404).json({error:'workflow template not found'});
  if(db.prepare("SELECT id FROM workflow_instances WHERE item_revision_id=? AND status='Active'").get(target.id))return res.status(409).json({error:'revision already has an active workflow'});
  const dueDate=clean(req.body?.dueDate);if(dueDate&&!/^\d{4}-\d{2}-\d{2}$/.test(dueDate))return res.status(400).json({error:'dueDate must be an ISO date (YYYY-MM-DD)'});
  const instance=transaction(()=>{const created=db.prepare('INSERT INTO workflow_instances (template_id,item_revision_id,started_by) VALUES (?,?,?)').run(template.id,target.id,req.user.id);const id=Number(created.lastInsertRowid);const steps=db.prepare('SELECT * FROM workflow_steps WHERE template_id=? ORDER BY step_order').all(template.id);const insert=db.prepare('INSERT INTO workflow_tasks (instance_id,step_order,name,role,status,assignee_id,due_date) VALUES (?,?,?,?,?,?,?)');for(const step of steps){let assignee;if(step.step_order===1)assignee=req.user.id;else assignee=db.prepare('SELECT id FROM users WHERE role=? ORDER BY id LIMIT 1').get(step.role)?.id||null;insert.run(id,step.step_order,step.name,step.role,step.step_order===1?'Open':'Pending',assignee,step.step_order===1?(dueDate||null):null)}db.prepare("UPDATE item_revisions SET status='In Review',version=version+1,date_modified=date('now') WHERE id=?").run(target.id);audit(req.user.id,'START','Workflow',id,null,{template:template.name,itemId,revision});return db.prepare('SELECT * FROM workflow_instances WHERE id=?').get(id)});
  res.status(201).json({instance});
});

workflowsRouter.get('/inbox',(req,res)=>{const tasks=db.prepare(`SELECT wt.id FROM workflow_tasks wt WHERE wt.status IN ('Open','Claimed') AND (wt.assignee_id=? OR (wt.assignee_id IS NULL AND wt.role=?)) ORDER BY wt.created_at,wt.id`).all(req.user.id,req.user.role).map(row=>taskDetail(row.id));res.json({tasks})});

workflowsRouter.get('/instances/:instanceId',(req,res)=>{const instance=db.prepare(`SELECT wi.*,tpl.name AS template_name,i.item_id,i.name AS item_name,r.revision,r.status AS revision_status,u.display_name AS started_by_name FROM workflow_instances wi JOIN workflow_templates tpl ON tpl.id=wi.template_id JOIN item_revisions r ON r.id=wi.item_revision_id JOIN items i ON i.id=r.item_id LEFT JOIN users u ON u.id=wi.started_by WHERE wi.id=?`).get(req.params.instanceId);if(!instance)return res.status(404).json({error:'workflow not found'});const tasks=db.prepare('SELECT * FROM workflow_tasks WHERE instance_id=? ORDER BY step_order').all(instance.id).map(t=>({...t,due_status:dueStatus(t),decisions:db.prepare(`SELECT d.*,u.display_name AS user_name FROM workflow_decisions d LEFT JOIN users u ON u.id=d.user_id WHERE d.task_id=? ORDER BY d.id`).all(t.id)}));res.json({instance:{...instance,tasks}})});

workflowsRouter.post('/tasks/:taskId/claim',(req,res)=>{const task=taskDetail(req.params.taskId);if(!task)return res.status(404).json({error:'task not found'});if(task.status!=='Open')return res.status(409).json({error:'task is not open'});if(!eligible(task,req.user))return res.status(403).json({error:'task is assigned to another user or role'});db.prepare("UPDATE workflow_tasks SET assignee_id=?,status='Claimed' WHERE id=?").run(req.user.id,task.id);audit(req.user.id,'CLAIM','WorkflowTask',task.id,task,{assigneeId:req.user.id,status:'Claimed'});res.json({task:taskDetail(task.id)})});

workflowsRouter.post('/tasks/:taskId/decision',(req,res)=>{const decision=clean(req.body?.decision).toLowerCase(),comment=clean(req.body?.comment);if(!['approve','reject','rework'].includes(decision))return res.status(400).json({error:'decision must be approve, reject, or rework'});const task=taskDetail(req.params.taskId);if(!task)return res.status(404).json({error:'task not found'});if(!['Open','Claimed'].includes(task.status))return res.status(409).json({error:'task is already complete'});if(!eligible(task,req.user))return res.status(403).json({error:'task is assigned to another user or role'});
  const result=transaction(()=>{
    db.prepare("UPDATE workflow_tasks SET status='Completed',assignee_id=?,comment=?,decided_at=datetime('now') WHERE id=?").run(req.user.id,comment,task.id);
    db.prepare('INSERT INTO workflow_decisions (task_id,user_id,decision,comment) VALUES (?,?,?,?)').run(task.id,req.user.id,decision,comment);
    const instance=db.prepare('SELECT * FROM workflow_instances WHERE id=?').get(task.instance_id);
    const transition=db.prepare('SELECT * FROM workflow_step_transitions WHERE template_id=? AND from_step=? AND on_decision=?').get(instance.template_id,task.step_order,decision);
    let instanceStatus='Active';
    if(transition){
      if(transition.to_step){activateStep(instance,transition.to_step)}
      else{instanceStatus=decision==='approve'?'Completed':decision==='reject'?'Rejected':'Rework';endInstance(instance,instanceStatus,task.id)}
    }else if(decision==='approve'){
      const next=db.prepare("SELECT * FROM workflow_tasks WHERE instance_id=? AND status='Pending' ORDER BY step_order LIMIT 1").get(task.instance_id);
      if(next){db.prepare("UPDATE workflow_tasks SET status='Open' WHERE id=?").run(next.id);db.prepare('UPDATE workflow_instances SET current_step=? WHERE id=?').run(next.step_order,task.instance_id)}
      else{instanceStatus='Completed';endInstance(instance,'Completed',task.id)}
    }else{instanceStatus=decision==='reject'?'Rejected':'Rework';endInstance(instance,instanceStatus,task.id)}
    audit(req.user.id,decision.toUpperCase(),'WorkflowTask',task.id,task,{decision,comment,instanceStatus});
    return{instanceStatus};
  });
  res.json(result);
});

workflowsRouter.post('/tasks/:taskId/delegate',(req,res)=>{
  const task=taskDetail(req.params.taskId);if(!task)return res.status(404).json({error:'task not found'});
  if(!['Open','Claimed'].includes(task.status))return res.status(409).json({error:'task is already complete'});
  if(!eligible(task,req.user)&&roleRank[req.user.role]<roleRank.Manager)return res.status(403).json({error:'only the assignee or a manager can delegate this task'});
  const toUser=db.prepare('SELECT * FROM users WHERE username=? OR id=?').get(clean(req.body?.toUsername),Number(req.body?.toUserId)||0);
  if(!toUser)return res.status(404).json({error:'delegate target user not found'});
  if(roleRank[toUser.role]<roleRank[task.role])return res.status(400).json({error:`delegate must hold at least the ${task.role} role`});
  const fromUserId=task.assignee_id;
  transaction(()=>{
    db.prepare("UPDATE workflow_tasks SET assignee_id=?,status='Open' WHERE id=?").run(toUser.id,task.id);
    db.prepare('INSERT INTO workflow_task_events (task_id,event_type,from_user_id,to_user_id,actor_id,note) VALUES (?,?,?,?,?,?)').run(task.id,'Delegate',fromUserId,toUser.id,req.user.id,clean(req.body?.note));
  });
  audit(req.user.id,'DELEGATE','WorkflowTask',task.id,{assignee_id:fromUserId},{assignee_id:toUser.id});
  res.json({task:taskDetail(task.id)});
});

workflowsRouter.post('/tasks/:taskId/escalate',requireRole('Manager'),(req,res)=>{
  const task=taskDetail(req.params.taskId);if(!task)return res.status(404).json({error:'task not found'});
  if(!['Open','Claimed'].includes(task.status))return res.status(409).json({error:'task is already complete'});
  const toUser=db.prepare('SELECT * FROM users WHERE username=? OR id=?').get(clean(req.body?.toUsername),Number(req.body?.toUserId)||req.user.id);
  if(!toUser)return res.status(404).json({error:'escalation target user not found'});
  const fromUserId=task.assignee_id;
  transaction(()=>{
    db.prepare("UPDATE workflow_tasks SET assignee_id=?,status='Open' WHERE id=?").run(toUser.id,task.id);
    db.prepare('INSERT INTO workflow_task_events (task_id,event_type,from_user_id,to_user_id,actor_id,note) VALUES (?,?,?,?,?,?)').run(task.id,'Escalate',fromUserId,toUser.id,req.user.id,clean(req.body?.reason));
  });
  audit(req.user.id,'ESCALATE','WorkflowTask',task.id,{assignee_id:fromUserId},{assignee_id:toUser.id});
  res.json({task:taskDetail(task.id)});
});

workflowsRouter.patch('/tasks/:taskId/due-date',requireRole('Designer'),(req,res)=>{
  const task=taskDetail(req.params.taskId);if(!task)return res.status(404).json({error:'task not found'});
  const dueDate=clean(req.body?.dueDate);
  if(dueDate&&!/^\d{4}-\d{2}-\d{2}$/.test(dueDate))return res.status(400).json({error:'dueDate must be an ISO date (YYYY-MM-DD)'});
  db.prepare('UPDATE workflow_tasks SET due_date=? WHERE id=?').run(dueDate||null,task.id);
  audit(req.user.id,'DUE_DATE','WorkflowTask',task.id,{due_date:task.due_date},{due_date:dueDate||null});
  res.json({task:taskDetail(task.id)});
});

workflowsRouter.get('/tasks/:taskId/events',(req,res)=>{
  const task=taskDetail(req.params.taskId);if(!task)return res.status(404).json({error:'task not found'});
  const events=db.prepare(`SELECT e.*,f.display_name AS from_name,t.display_name AS to_name,a.display_name AS actor_name
    FROM workflow_task_events e LEFT JOIN users f ON f.id=e.from_user_id LEFT JOIN users t ON t.id=e.to_user_id LEFT JOIN users a ON a.id=e.actor_id
    WHERE e.task_id=? ORDER BY e.id`).all(task.id);
  res.json({events});
});
