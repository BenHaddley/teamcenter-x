import { createHash } from 'node:crypto';

const SALT = 'tcx-local:';

export function hashPassword(password) {
  return createHash('sha256').update(SALT + password).digest('hex');
}