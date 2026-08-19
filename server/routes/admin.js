import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole, roleRank } from '../auth.js';
import { hashPassword } from '../password.js';
import { audit } from '../audit.js';
import { hasObjectAccess, permissions, principalTypes } from '../acl.js';

export const adminRouter = Router();
adminRouter.use(requireAuth);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const roles = new Set(Object.keys(roleRank));

function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.display_name, role: u.role, active: !!u.active,
    groups: db.prepare('SELECT g.id,g.name FROM user_groups ug JOIN groups g ON g.id=ug.group_id WHERE ug.user_id=?').all(u.id) };
}

adminRouter.get('/users', requireRole('Manager'), (req, res) => {
  res.json({ users: db.prepare('SELECT * FROM users ORDER BY username').all().map(publicUser) });
});

adminRouter.get('/roles', requireRole('Manager'), (req,res) => res.json({roles:Object.entries(roleRank).map(([name,rank])=>({name,rank,fixed:true})),permissions,principalTypes}));

adminRouter.post('/users', requireRole('Administrator'), (req, res) => {
  const username = clean(req.body?.username); const displayName = clean(req.body?.displayName) || username;
  const role = clean(req.body?.role) || 'Viewer'; const password = clean(req.body?.password) || Math.random().toString(36).slice(2, 12);
  if (!username) return res.status(400).json({ error: 'username is required' });
  if (!roles.has(role)) return res.status(400).json({ error: `role must be one of ${[...roles].join(', ')}` });
  try {
    const created = db.prepare('INSERT INTO users (username, password, display_name, role) VALUES (?, ?, ?, ?)')
      .run(username, hashPassword(password), displayName, role);
    const groupIds = Array.isArray(req.body?.groupIds) ? req.body.groupIds : [];
    const insertMembership = db.prepare('INSERT OR IGNORE INTO user_groups (user_id, group_id) VALUES (?, ?)');
    for (const gid of groupIds) insertMembership.run(created.lastInsertRowid, Number(gid));
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(created.lastInsertRowid);
    audit(req.user.id, 'CREATE', 'User', created.lastInsertRowid, null, publicUser(user));
    res.status(201).json({ user: publicUser(user) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'username already exists' }); throw error; }
});

adminRouter.patch('/users/:userId', requireRole('Administrator'), (req, res) => {
  const before = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.userId);
  if (!before) return res.status(404).json({ error: 'user not found' });
  const role = clean(req.body?.role) || before.role;
  if (!roles.has(role)) return res.status(400).json({ error: `role must be one of ${[...roles].join(', ')}` });
  if (before.role === 'Administrator' && role !== 'Administrator' && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='Administrator' AND active=1").get().n <= 1)
    return res.status(409).json({ error: 'cannot remove the last active Administrator' });
  const active = req.body?.active === undefined ? before.active : (req.body.active ? 1 : 0);
  const displayName = clean(req.body?.displayName) || before.display_name;
  db.prepare('UPDATE users SET display_name=?, role=?, active=? WHERE id=?').run(displayName, role, active, before.id);
  if (Array.isArray(req.body?.groupIds)) {
    db.prepare('DELETE FROM user_groups WHERE user_id=?').run(before.id);
    const insertMembership = db.prepare('INSERT OR IGNORE INTO user_groups (user_id, group_id) VALUES (?, ?)');
    for (const gid of req.body.groupIds) insertMembership.run(before.id, Number(gid));
  }
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(before.id);
  const after = db.prepare('SELECT * FROM users WHERE id = ?').get(before.id);
  audit(req.user.id, 'UPDATE', 'User', before.id, publicUser(before), publicUser(after));
  res.json({ user: publicUser(after) });
});

adminRouter.get('/groups', (req, res) => {
  res.json({ groups: db.prepare('SELECT * FROM groups ORDER BY name').all().map((g) => ({ ...g,
    members: db.prepare('SELECT u.id,u.username,u.display_name FROM user_groups ug JOIN users u ON u.id=ug.user_id WHERE ug.group_id=?').all(g.id) })) });
});

adminRouter.post('/groups', requireRole('Administrator'), (req, res) => {
  const name = clean(req.body?.name); if (!name) return res.status(400).json({ error: 'name is required' });
  try {
    const created = db.prepare('INSERT INTO groups (name, description) VALUES (?, ?)').run(name, clean(req.body?.description));
    audit(req.user.id, 'CREATE', 'Group', created.lastInsertRowid, null, { name });
    res.status(201).json({ group: db.prepare('SELECT * FROM groups WHERE id=?').get(created.lastInsertRowid) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'group already exists' }); throw error; }
});

adminRouter.post('/groups/:groupId/members', requireRole('Administrator'), (req, res) => {
  const group = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.groupId); if (!group) return res.status(404).json({ error: 'group not found' });
  const user = db.prepare('SELECT * FROM users WHERE id=? OR username=?').get(Number(req.body?.userId) || 0, clean(req.body?.username));
  if (!user) return res.status(404).json({ error: 'user not found' });
  if(db.prepare('SELECT 1 FROM user_groups WHERE user_id=? AND group_id=?').get(user.id,group.id))return res.status(409).json({error:'user is already a member of this group'});
  db.prepare('INSERT INTO user_groups (user_id, group_id) VALUES (?, ?)').run(user.id, group.id);
  audit(req.user.id, 'ADD_MEMBER', 'Group', group.id, null, { userId: user.id });
  res.status(201).json({ group: { ...group, members: db.prepare('SELECT u.id,u.username,u.display_name FROM user_groups ug JOIN users u ON u.id=ug.user_id WHERE ug.group_id=?').all(group.id) } });
});

adminRouter.delete('/groups/:groupId/members/:userId', requireRole('Administrator'), (req, res) => {
  const removed=db.prepare('DELETE FROM user_groups WHERE group_id=? AND user_id=?').run(req.params.groupId, req.params.userId);if(!removed.changes)return res.status(404).json({error:'group membership not found'});
  audit(req.user.id, 'REMOVE_MEMBER', 'Group', req.params.groupId, { userId: Number(req.params.userId) }, null);
  res.status(204).end();
});

adminRouter.get('/projects/:projectId/members', (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=? OR project_id=?').get(req.params.projectId, req.params.projectId);
  if (!project) return res.status(404).json({ error: 'project not found' });
  res.json({ members: db.prepare('SELECT pm.role AS project_role,u.id,u.username,u.display_name FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=?').all(project.id) });
});

adminRouter.get('/acl/objects',requireRole('Manager'),(req,res)=>{
  const specs=[
    ['Dataset',"SELECT id,name AS label,kind AS detail FROM datasets"],['Requirement',"SELECT id,req_id||' · '||title AS label,status AS detail FROM requirements WHERE archived_at IS NULL"],
    ['Change',"SELECT id,change_id||' · '||title AS label,status AS detail FROM changes"],['Quality',"SELECT id,quality_id||' · '||title AS label,status AS detail FROM quality_records"],
    ['FMEA',"SELECT id,fmea_id||' · '||title AS label,status AS detail FROM fmea_analyses"],['Compliance',"SELECT id,title AS label,status AS detail FROM compliance_records"],
    ['ProcessPlan',"SELECT id,process_id||' · '||name AS label,status AS detail FROM process_plans"],['Supplier',"SELECT id,supplier_id||' · '||name AS label,status AS detail FROM suppliers"]
  ];const objects=specs.flatMap(([objectType,sql])=>db.prepare(sql).all().map(row=>({objectType,...row})));res.json({objects});
});

adminRouter.post('/projects/:projectId/members', requireRole('Manager'), (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=? OR project_id=?').get(req.params.projectId, req.params.projectId);
  if (!project) return res.status(404).json({ error: 'project not found' });
  const user = db.prepare('SELECT * FROM users WHERE id=? OR username=?').get(Number(req.body?.userId) || 0, clean(req.body?.username));
  if (!user) return res.status(404).json({ error: 'user not found' });
  if(db.prepare('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?').get(project.id,user.id))return res.status(409).json({error:'user is already a member of this project'});
  db.prepare('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)').run(project.id, user.id, clean(req.body?.role) || 'Member');
  audit(req.user.id, 'ADD_MEMBER', 'Project', project.id, null, { userId: user.id });
  res.status(201).json({ members: db.prepare('SELECT pm.role AS project_role,u.id,u.username,u.display_name FROM project_members pm JOIN users u ON u.id=pm.user_id WHERE pm.project_id=?').all(project.id) });
});

adminRouter.delete('/projects/:projectId/members/:userId', requireRole('Manager'), (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=? OR project_id=?').get(req.params.projectId, req.params.projectId);
  if (!project) return res.status(404).json({ error: 'project not found' });
  const removed=db.prepare('DELETE FROM project_members WHERE project_id=? AND user_id=?').run(project.id, req.params.userId);if(!removed.changes)return res.status(404).json({error:'project membership not found'});
  audit(req.user.id, 'REMOVE_MEMBER', 'Project', project.id, { userId: Number(req.params.userId) }, null);
  res.status(204).end();
});

adminRouter.get('/acl', (req, res) => {
  const objectType = clean(req.query.objectType); const objectId = Number(req.query.objectId);
  if (!objectType || !objectId) return res.status(400).json({ error: 'objectType and objectId query parameters are required' });
  res.json({ entries: db.prepare('SELECT * FROM acl_entries WHERE object_type=? AND object_id=? ORDER BY id').all(objectType, objectId) });
});

adminRouter.get('/acl/effective', (req,res) => {
  const objectType=clean(req.query.objectType),objectId=Number(req.query.objectId);if(!objectType||!objectId)return res.status(400).json({error:'objectType and objectId query parameters are required'});
  const access=Object.fromEntries(permissions.map(permission=>[permission,hasObjectAccess(req.user,objectType,objectId,permission)]));
  res.json({objectType,objectId,user:{id:req.user.id,username:req.user.username,role:req.user.role},access,semantics:'true/false is an explicit ACL decision; null means no explicit ACL exists and the route default/role gate applies'});
});

adminRouter.post('/acl', requireRole('Manager'), (req, res) => {
  const objectType = clean(req.body?.objectType); const objectId = Number(req.body?.objectId);
  const principalType = clean(req.body?.principalType); const principalId = clean(String(req.body?.principalId ?? ''));
  const permission = clean(req.body?.permission);
  if (!objectType || !objectId) return res.status(400).json({ error: 'objectType and objectId are required' });
  if (!principalTypes.includes(principalType)) return res.status(400).json({ error: `principalType must be one of ${principalTypes.join(', ')}` });
  if (!permissions.includes(permission)) return res.status(400).json({ error: `permission must be one of ${permissions.join(', ')}` });
  if (!principalId) return res.status(400).json({ error: 'principalId is required' });
  const principalExists=principalType==='User'?db.prepare('SELECT 1 FROM users WHERE id=?').get(Number(principalId)):principalType==='Group'?db.prepare('SELECT 1 FROM groups WHERE id=?').get(Number(principalId)):roles.has(principalId);
  if(!principalExists)return res.status(404).json({error:`${principalType.toLowerCase()} principal not found`});
  try {
    const created = db.prepare('INSERT INTO acl_entries (object_type,object_id,principal_type,principal_id,permission,granted_by) VALUES (?,?,?,?,?,?)')
      .run(objectType, objectId, principalType, principalId, permission, req.user.id);
    audit(req.user.id, 'GRANT', 'ACL', created.lastInsertRowid, null, { objectType, objectId, principalType, principalId, permission });
    res.status(201).json({ entry: db.prepare('SELECT * FROM acl_entries WHERE id=?').get(created.lastInsertRowid) });
  } catch (error) { if (error.message.includes('UNIQUE')) return res.status(409).json({ error: 'this ACL entry already exists' }); throw error; }
});

adminRouter.delete('/acl/:entryId', requireRole('Manager'), (req, res) => {
  const entry = db.prepare('SELECT * FROM acl_entries WHERE id=?').get(req.params.entryId);
  if (!entry) return res.status(404).json({ error: 'ACL entry not found' });
  db.prepare('DELETE FROM acl_entries WHERE id=?').run(entry.id);
  audit(req.user.id, 'REVOKE', 'ACL', entry.id, entry, null);
  res.status(204).end();
});
