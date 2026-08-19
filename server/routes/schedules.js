import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { audit } from '../audit.js';

export const schedulesRouter = Router();
schedulesRouter.use(requireAuth);

const clean = (value) => typeof value === 'string' ? value.trim() : '';
const statuses = new Set(['Not Started', 'In Progress', 'Blocked', 'Completed', 'Cancelled']);
const priorities = new Set(['Low', 'Medium', 'High', 'Critical']);
const projectStatuses = new Set(['Active', 'On Hold', 'Completed', 'Cancelled']);
const dependencyTypes = new Set(['Finish-to-Start']);
const dateValue = (value) => {
  if (value === undefined || value === null || value === '') return '';
  const text = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? text : null;
};
const taskRow = (id) => db.prepare(`SELECT t.*, p.project_id AS project_code, p.name AS project_name,
  u.username AS assignee_username, u.display_name AS assignee_name
  FROM tasks t LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN users u ON u.id=t.assignee_id
  WHERE t.id=? OR t.task_id=?`).get(id, id);
const nextCode = (prefix, table, column) => {
  const rows=db.prepare(`SELECT ${column} AS code FROM ${table} WHERE ${column} LIKE ?`).all(`${prefix}-%`);
  const max=rows.reduce((n,row)=>Math.max(n,Number(row.code?.split('-')[1])||0),0);
  return `${prefix}-${String(max+1).padStart(5,'0')}`;
};
const userByUsername = (username) => username ? db.prepare('SELECT id, username, display_name FROM users WHERE username=?').get(username) : null;
const projectByCode = (code) => code ? db.prepare('SELECT * FROM projects WHERE project_id=?').get(code) : null;
const dependencyRows = (where='1=1', params=[]) => db.prepare(`SELECT d.id,d.dependency_type,d.created_at,
  predecessor.task_id AS predecessor_task_id,predecessor.name AS predecessor_name,predecessor.due_date AS predecessor_end_date,predecessor.archived_at AS predecessor_archived_at,
  successor.task_id AS successor_task_id,successor.name AS successor_name,successor.start_date AS successor_start_date,successor.archived_at AS successor_archived_at,
  creator.display_name AS created_by_name
  FROM task_dependencies d JOIN tasks predecessor ON predecessor.id=d.predecessor_task_id JOIN tasks successor ON successor.id=d.successor_task_id
  LEFT JOIN users creator ON creator.id=d.created_by WHERE ${where} ORDER BY d.id`).all(...params).map(row=>({...row,conflict:Boolean(row.dependency_type==='Finish-to-Start'&&row.predecessor_end_date&&row.successor_start_date&&row.successor_start_date<row.predecessor_end_date),active:!row.predecessor_archived_at&&!row.successor_archived_at}));
const taskDependencies = (task) => {const all=dependencyRows('d.predecessor_task_id=? OR d.successor_task_id=?',[task.id,task.id]);return {predecessors:all.filter(d=>d.successor_task_id===task.task_id),successors:all.filter(d=>d.predecessor_task_id===task.task_id)}};
function wouldCreateCycle(predecessorId,successorId) {
  const pending=[successorId],visited=new Set();
  const next=db.prepare(`SELECT d.successor_task_id FROM task_dependencies d JOIN tasks p ON p.id=d.predecessor_task_id JOIN tasks s ON s.id=d.successor_task_id WHERE d.predecessor_task_id=? AND p.archived_at IS NULL AND s.archived_at IS NULL`);
  while(pending.length){const current=pending.pop();if(current===predecessorId)return true;if(visited.has(current))continue;visited.add(current);for(const row of next.all(current))pending.push(row.successor_task_id)}
  return false;
}
function validateTask(body, before={}) {
  const title=body.title===undefined ? before.name : clean(body.title);
  const status=body.status===undefined ? (before.status||'Not Started') : clean(body.status);
  const priority=body.priority===undefined ? (before.priority||'Medium') : clean(body.priority);
  const startDate=body.startDate===undefined ? (before.start_date||'') : dateValue(body.startDate);
  const endDate=body.endDate===undefined ? (before.due_date||'') : dateValue(body.endDate);
  const progress=body.progress===undefined ? Number(before.progress||0) : Number(body.progress);
  const projectCode=body.projectId===undefined ? before.project_code : clean(body.projectId);
  const assigneeUsername=body.assignee===undefined ? before.assignee_username : clean(body.assignee);
  if(!title)return {error:'title is required'};
  if(!statuses.has(status))return {error:'invalid task status'};
  if(!priorities.has(priority))return {error:'invalid priority'};
  if(startDate===null||endDate===null)return {error:'dates must use YYYY-MM-DD and be valid calendar dates'};
  if(startDate&&endDate&&endDate<startDate)return {error:'end date cannot be earlier than start date'};
  if(!Number.isInteger(progress)||progress<0||progress>100)return {error:'progress must be an integer from 0 to 100'};
  const project=projectByCode(projectCode);if(!project)return {error:'project not found',statusCode:404};
  const assignee=assigneeUsername ? userByUsername(assigneeUsername) : null;if(assigneeUsername&&!assignee)return {error:'assignee not found',statusCode:404};
  return {title,status,priority,startDate,endDate,progress,project,assignee,description:body.description===undefined?(before.description||''):clean(body.description),milestone:body.milestone===undefined?Boolean(before.milestone):Boolean(body.milestone)};
}

schedulesRouter.get('/projects',(req,res)=>{const projects=db.prepare(`SELECT p.*,u.display_name AS owner_name,(SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.archived_at IS NULL) AS task_count FROM projects p LEFT JOIN users u ON u.id=p.owner_id ORDER BY p.project_id`).all();const users=db.prepare('SELECT username,display_name,role FROM users ORDER BY display_name').all();res.json({projects,users})});
schedulesRouter.post('/projects',requireRole('Designer'),(req,res)=>{const name=clean(req.body?.name),description=clean(req.body?.description),status=clean(req.body?.status)||'Active';if(!name)return res.status(400).json({error:'project name is required'});if(!projectStatuses.has(status))return res.status(400).json({error:'invalid project status'});const code=nextCode('PRJ','projects','project_id');const result=db.prepare('INSERT INTO projects (project_id,name,description,status,owner_id) VALUES (?,?,?,?,?)').run(code,name,description,status,req.user.id);const project=db.prepare('SELECT * FROM projects WHERE id=?').get(result.lastInsertRowid);audit(req.user.id,'CREATE','Project',code,null,project);res.status(201).json({project})});
schedulesRouter.get('/tasks',(req,res)=>{const clauses=['t.archived_at IS NULL'],params=[];for(const [query,column] of [['project','p.project_id'],['status','t.status'],['assignee','u.username']])if(clean(req.query[query])){clauses.push(`${column}=?`);params.push(clean(req.query[query]))}const timing=clean(req.query.timing);if(timing==='overdue')clauses.push("t.status NOT IN ('Completed','Cancelled') AND t.due_date<>'' AND t.due_date<date('now','localtime')");if(timing==='upcoming')clauses.push("t.status NOT IN ('Completed','Cancelled') AND t.due_date>=date('now','localtime')");const tasks=db.prepare(`SELECT t.*,p.project_id AS project_code,p.name AS project_name,u.username AS assignee_username,u.display_name AS assignee_name FROM tasks t LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN users u ON u.id=t.assignee_id WHERE ${clauses.join(' AND ')} ORDER BY CASE WHEN t.due_date='' THEN 1 ELSE 0 END,t.due_date,t.id`).all(...params);const ids=new Set(tasks.map(t=>t.task_id));const dependencies=dependencyRows().filter(d=>d.active&&(ids.has(d.predecessor_task_id)||ids.has(d.successor_task_id)));res.json({tasks,total:tasks.length,dependencies})});
schedulesRouter.post('/tasks',requireRole('Designer'),(req,res)=>{const values=validateTask(req.body||{});if(values.error)return res.status(values.statusCode||400).json({error:values.error});const code=nextCode('TASK','tasks','task_id');const result=db.prepare(`INSERT INTO tasks (task_id,name,description,status,owner,due_date,project_id,assignee_id,start_date,progress,milestone,priority,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'),datetime('now'))`).run(code,values.title,values.description,values.status,values.assignee?.username||'',values.endDate,values.project.id,values.assignee?.id||null,values.startDate,values.status==='Completed'?100:values.progress,values.milestone?1:0,values.priority);const task=taskRow(result.lastInsertRowid);audit(req.user.id,'CREATE','ScheduleTask',code,null,task);res.status(201).json({task})});
schedulesRouter.get('/tasks/:taskId',(req,res)=>{const task=taskRow(req.params.taskId);if(!task||task.archived_at)return res.status(404).json({error:'task not found'});res.json({task,dependencies:taskDependencies(task)})});
schedulesRouter.get('/tasks/:taskId/dependencies',(req,res)=>{const task=taskRow(req.params.taskId);if(!task||task.archived_at)return res.status(404).json({error:'task not found'});res.json({taskId:task.task_id,...taskDependencies(task)})});
schedulesRouter.post('/tasks/:taskId/dependencies',requireRole('Designer'),(req,res)=>{const successor=taskRow(req.params.taskId);if(!successor)return res.status(404).json({error:'successor task not found'});if(successor.archived_at)return res.status(409).json({error:'archived tasks cannot participate in new dependencies'});const predecessor=taskRow(clean(req.body?.predecessorTaskId));if(!predecessor)return res.status(404).json({error:'predecessor task not found'});if(predecessor.archived_at)return res.status(409).json({error:'archived tasks cannot participate in new dependencies'});const type=clean(req.body?.type)||'Finish-to-Start';if(!dependencyTypes.has(type))return res.status(400).json({error:'invalid dependency type'});if(predecessor.id===successor.id)return res.status(400).json({error:'a task cannot depend on itself'});if(predecessor.project_id!==successor.project_id)return res.status(400).json({error:'dependencies must stay within the same project'});if(db.prepare('SELECT id FROM task_dependencies WHERE predecessor_task_id=? AND successor_task_id=? AND dependency_type=?').get(predecessor.id,successor.id,type))return res.status(409).json({error:'this dependency already exists'});if(wouldCreateCycle(predecessor.id,successor.id))return res.status(409).json({error:'this dependency would create a scheduling cycle'});const result=db.prepare('INSERT INTO task_dependencies (predecessor_task_id,successor_task_id,dependency_type,created_by) VALUES (?,?,?,?)').run(predecessor.id,successor.id,type,req.user.id);const dependency=dependencyRows('d.id=?',[result.lastInsertRowid])[0];audit(req.user.id,'ADD_DEPENDENCY','ScheduleTask',successor.task_id,null,{dependencyId:dependency.id,predecessorTaskId:predecessor.task_id,successorTaskId:successor.task_id,type});res.status(201).json({dependency})});
schedulesRouter.delete('/tasks/:taskId/dependencies/:dependencyId',requireRole('Designer'),(req,res)=>{const task=taskRow(req.params.taskId);if(!task||task.archived_at)return res.status(404).json({error:'task not found'});const dependency=db.prepare('SELECT * FROM task_dependencies WHERE id=? AND (predecessor_task_id=? OR successor_task_id=?)').get(req.params.dependencyId,task.id,task.id);if(!dependency)return res.status(404).json({error:'dependency not found'});db.prepare('DELETE FROM task_dependencies WHERE id=?').run(dependency.id);audit(req.user.id,'REMOVE_DEPENDENCY','ScheduleTask',task.task_id,dependency,null);res.status(204).end()});
schedulesRouter.patch('/tasks/:taskId',requireRole('Designer'),(req,res)=>{const before=taskRow(req.params.taskId);if(!before||before.archived_at)return res.status(404).json({error:'task not found'});const values=validateTask(req.body||{},before);if(values.error)return res.status(values.statusCode||400).json({error:values.error});if(values.project.id!==before.project_id&&db.prepare('SELECT id FROM task_dependencies WHERE predecessor_task_id=? OR successor_task_id=?').get(before.id,before.id))return res.status(409).json({error:'remove task dependencies before moving the task to another project'});const progress=values.status==='Completed'?100:values.progress;db.prepare(`UPDATE tasks SET name=?,description=?,status=?,owner=?,due_date=?,project_id=?,assignee_id=?,start_date=?,progress=?,milestone=?,priority=?,updated_at=datetime('now') WHERE id=?`).run(values.title,values.description,values.status,values.assignee?.username||'',values.endDate,values.project.id,values.assignee?.id||null,values.startDate,progress,values.milestone?1:0,values.priority,before.id);const after=taskRow(before.id);audit(req.user.id,'UPDATE','ScheduleTask',before.task_id,before,after);res.json({task:after})});
schedulesRouter.delete('/tasks/:taskId',requireRole('Designer'),(req,res)=>{const before=taskRow(req.params.taskId);if(!before||before.archived_at)return res.status(404).json({error:'task not found'});db.prepare("UPDATE tasks SET archived_at=datetime('now'),updated_at=datetime('now') WHERE id=?").run(before.id);audit(req.user.id,'ARCHIVE','ScheduleTask',before.task_id,before,{...before,archived_at:'now'});res.status(204).end()});
