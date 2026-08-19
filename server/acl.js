import { db } from './db.js';

export const permissions = ['Read', 'Create', 'Modify', 'Delete', 'Administer'];
export const principalTypes = ['User', 'Group', 'Role'];

export function userGroupIds(userId) {
  return db.prepare('SELECT group_id FROM user_groups WHERE user_id = ?').all(userId).map((r) => r.group_id);
}

/**
 * Returns true/false when ACL entries exist for this object (explicit decision),
 * or null when none are configured — callers should fall back to their default role gate.
 */
export function hasObjectAccess(user, objectType, objectId, permission) {
  const entries = db.prepare('SELECT * FROM acl_entries WHERE object_type = ? AND object_id = ?').all(objectType, objectId);
  if (!entries.length) return null;
  if (user.role === 'Administrator') return true;
  const groupIds = new Set(userGroupIds(user.id));
  return entries.some((e) => (e.permission === permission || e.permission === 'Administer') && (
    (e.principal_type === 'User' && Number(e.principal_id) === user.id) ||
    (e.principal_type === 'Role' && e.principal_id === user.role) ||
    (e.principal_type === 'Group' && groupIds.has(Number(e.principal_id)))
  ));
}

/** Express middleware: enforces ACL only when entries exist for the resolved object; otherwise passes through to the route's own role gate. */
export function requireObjectAccess(objectType, permission, resolveObjectId) {
  return (req, res, next) => {
    const objectId = resolveObjectId(req);
    if (!objectId) return next();
    const allowed = hasObjectAccess(req.user, objectType, objectId, permission);
    if (allowed === false) return res.status(403).json({ error: `insufficient permission (${objectType} ${permission})` });
    next();
  };
}
