import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SALT = 'tcx-local:';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${digest}`;
}

export function verifyPassword(password, stored) {
  if (stored.startsWith('scrypt:')) {
    const [, salt, expectedHex] = stored.split(':');
    const actual = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  const legacy = createHash('sha256').update(SALT + password).digest('hex');
  const actual = Buffer.from(legacy, 'hex');
  const expected = Buffer.from(stored, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function needsPasswordUpgrade(stored) {
  return !stored.startsWith('scrypt:');
}
