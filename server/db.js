import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './password.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');
mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'teamcenter.db'));

db.exec(`
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  username    TEXT NOT NULL UNIQUE,
  password    TEXT NOT NULL,
  display_name TEXT NOT NULL,
  group_name  TEXT NOT NULL DEFAULT 'Design',
  role        TEXT NOT NULL DEFAULT 'Designer'
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  part_number TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT 'Part'
);

CREATE TABLE IF NOT EXISTS item_revisions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id         INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  revision        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'In Work',
  release_status  TEXT NOT NULL DEFAULT '',
  owner           TEXT NOT NULL DEFAULT '',
  part_category   TEXT NOT NULL DEFAULT '',
  class_name      TEXT NOT NULL DEFAULT '',
  cost            TEXT NOT NULL DEFAULT '',
  hardness        TEXT NOT NULL DEFAULT '',
  make_or_buy     TEXT NOT NULL DEFAULT '',
  material        TEXT NOT NULL DEFAULT '',
  date_created    TEXT NOT NULL DEFAULT (date('now')),
  date_modified   TEXT NOT NULL DEFAULT (date('now')),
  UNIQUE (item_id, revision)
);

CREATE TABLE IF NOT EXISTS datasets (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  item_revision_id  INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  named_reference   TEXT NOT NULL DEFAULT '',
  kind              TEXT NOT NULL DEFAULT 'Document'
);

CREATE TABLE IF NOT EXISTS bom_lines (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_revision_id   INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  child_revision_id    INTEGER NOT NULL REFERENCES item_revisions(id),
  quantity             REAL NOT NULL DEFAULT 1,
  find_number          TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS favorites (
  item_revision_id  INTEGER PRIMARY KEY REFERENCES item_revisions(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tasks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'Open',
  owner           TEXT NOT NULL DEFAULT '',
  due_date        TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS discussions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  body            TEXT NOT NULL DEFAULT '',
  item_revision_id INTEGER REFERENCES item_revisions(id) ON DELETE SET NULL
);
`);

function seed() {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get();
  const items = db.prepare('SELECT COUNT(*) AS n FROM items').get();
  if (users.n > 0 && items.n > 0) return;

  const insertUser = db.prepare(
    'INSERT INTO users (username, password, display_name, group_name, role) VALUES (?, ?, ?, ?, ?)'
  );
  insertUser.run('ed', hashPassword('password'), 'Ed Meridian', 'Design', 'Designer');
  insertUser.run('a7b98b05', hashPassword('password'), 'Trial User', 'Design', 'Designer');

  const insertItem = db.prepare(
    'INSERT INTO items (item_id, name, description, part_number, kind) VALUES (?, ?, ?, ?, ?)'
  );
  const insertRev = db.prepare(
    'INSERT INTO item_revisions (item_id, revision, status, release_status, owner, part_category, class_name, cost, hardness, make_or_buy, material) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insertDataset = db.prepare(
    'INSERT INTO datasets (item_revision_id, name, named_reference, kind) VALUES (?, ?, ?, ?)'
  );
  const insertBom = db.prepare(
    'INSERT INTO bom_lines (parent_revision_id, child_revision_id, quantity, find_number) VALUES (?, ?, ?, ?)'
  );
  const insertFavorite = db.prepare(
    'INSERT INTO favorites (item_revision_id, position) VALUES (?, ?)'
  );
  const insertTask = db.prepare(
    'INSERT INTO tasks (name, description, status, owner, due_date) VALUES (?, ?, ?, ?, ?)'
  );
  const insertDiscussion = db.prepare(
    'INSERT INTO discussions (name, body, item_revision_id) VALUES (?, ?, ?)'
  );

  const asm = insertItem.run('000970', 'Torque Arm.asm', 'Torque arm assembly', 'TA-000970', 'Assembly');
  const par = insertItem.run('000971', 'Torque Arm_O.par', 'Torque arm part', 'TA-000971', 'Part');

  const asmRev = insertRev.run(asm.lastInsertRowid, 'A', 'Released', 'Released', 'ed', 'Assembly', '', '', '', '', 'Steel');
  const parRev = insertRev.run(par.lastInsertRowid, 'A', 'Released', 'Released', 'ed', 'Part', '', '', '', 'Make', 'Steel');

  insertDataset.run(asmRev.lastInsertRowid, 'Torque Arm Assembly Model', 'torque_arm_asm.prt', 'CAD Model');
  insertDataset.run(parRev.lastInsertRowid, 'Torque Arm Part Model', 'torque_arm_o.par', 'CAD Model');
  insertDataset.run(parRev.lastInsertRowid, 'Torque Arm Drawing', 'torque_arm_o.pdf', 'Drawing');

  insertBom.run(asmRev.lastInsertRowid, parRev.lastInsertRowid, 1, '10');

  const landing = [
    ['000746', 'Gearmotor Main Assembly', 'Gearmotor main assembly', 'GM-000746', 'Assembly', 'A', 'Released', 'ed', 'Assembly', 'Steel'],
    ['000811', 'Gearmotor specifications', 'Gearmotor specification document', 'GM-000811', 'Document', 'A', 'Released', 'ed', 'Specification', ''],
    ['000745', 'Torque Arm', 'Torque arm', 'TA-000745', 'Part', 'A', 'Released', 'ed', 'Part', 'Steel'],
    ['000321', 'Gearmotor_Main_Assembly', 'Gearmotor main assembly (compact)', 'GM-000321', 'Assembly', 'A', 'Released', 'ed', 'Assembly', 'Steel'],
    ['000778', 'Electrical Conduit Cover', 'Electrical conduit cover', 'EC-000778', 'Part', 'A', 'In Work', 'ed', 'Part', 'Aluminum'],
    ['000775', 'Gear Output Drive Shaft', 'Gear output drive shaft', 'GD-000775', 'Part', 'A', 'Released', 'ed', 'Part', 'Steel'],
    ['000868', 'Gearmotor_Main_Assembly.asm', 'Gearmotor main assembly (SE model)', 'GM-000868', 'Assembly', 'A', 'In Work', 'ed', 'Assembly', 'Steel'],
    ['000814', 'Mechanical Domain', 'Mechanical domain specification', 'MD-000814', 'Document', 'A', 'In Work', 'ed', 'Specification', ''],
    ['000748', 'Gearbox Input Flange', 'Gearbox input flange', 'GF-000748', 'Part', 'A', 'Released', 'ed', 'Part', 'Steel'],
    ['000760', 'Gearbox Frame', 'Gearbox frame', 'GF-000760', 'Part', 'A', 'In Work', 'ed', 'Part', 'Steel']
  ];
  const revIds = {};
  revIds[asmRev.lastInsertRowid] = asmRev.lastInsertRowid;
  revIds[parRev.lastInsertRowid] = parRev.lastInsertRowid;
  const latestRev = (id) => db.prepare('SELECT id FROM item_revisions WHERE item_id = ? ORDER BY revision DESC LIMIT 1').get(id).id;

  for (const [id, name, desc, pn, kind, rev, status, owner, cat, mat] of landing) {
    const item = insertItem.run(id, name, desc, pn, kind);
    const r = insertRev.run(item.lastInsertRowid, rev, status, '', owner, cat, '', '', '', '', mat);
    insertDataset.run(r.lastInsertRowid, `${name} model`, `${name}.prt`, 'CAD Model');
    revIds[id] = latestRev(item.lastInsertRowid);
  }

  const favOrder = ['000321', '000775', '000748', '000760', '000745', '000811', '000746'];
  favOrder.forEach((id, i) => insertFavorite.run(revIds[id], i));

  insertTask.run('Create Task', '', 'Open', 'ed', '');
  insertTask.run('Update the Torque Arm part', 'Update the torque arm part model with the latest changes', 'In Progress', 'ed', '');
  insertTask.run('Review torque arm', 'Review the torque arm design before release', 'Open', 'ed', '');
  insertTask.run('Quality inspection', 'Run quality inspection on the gearmotor assembly', 'Open', 'ed', '');

  insertDiscussion.run(
    'Auto [000814/A;1-Mechanical Domain]',
    'Mechanical specifications and requirements for HD gearmotor',
    revIds['000814']
  );
  insertDiscussion.run(
    '[000321/A;1-Gearmotor_Main_Assembly]',
    'Motor performance needs addressed',
    revIds['000321']
  );
  insertDiscussion.run(
    '[000970/A;1-Torque Arm.asm]',
    'Torque arm assembly review comments',
    asmRev.lastInsertRowid
  );
}

seed();