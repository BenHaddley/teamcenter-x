import { db } from './db.js';

export function audit(userId, action, entityType, entityId, before = null, after = null) {
  db.prepare(`INSERT INTO audit_events (user_id, action, entity_type, entity_id, before_json, after_json)
    VALUES (?, ?, ?, ?, ?, ?)`).run(userId, action, entityType, String(entityId), before && JSON.stringify(before), after && JSON.stringify(after));
}
