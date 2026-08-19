import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './password.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const databasePath = process.env.TCX_DATABASE_PATH || path.join(__dirname, '..', 'data', 'teamcenter.db');
const dataDir = path.dirname(databasePath);
mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(databasePath);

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

CREATE TABLE IF NOT EXISTS projects (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'Active',
  owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_dependencies (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  predecessor_task_id INTEGER NOT NULL REFERENCES tasks(id),
  successor_task_id   INTEGER NOT NULL REFERENCES tasks(id),
  dependency_type     TEXT NOT NULL DEFAULT 'Finish-to-Start',
  created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(predecessor_task_id, successor_task_id, dependency_type)
);

CREATE TABLE IF NOT EXISTS discussions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  body            TEXT NOT NULL DEFAULT '',
  item_revision_id INTEGER REFERENCES item_revisions(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dataset_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset_id INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(dataset_id, version)
);

CREATE TABLE IF NOT EXISTS model_derivatives (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  source_dataset_id  INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  source_file_id     INTEGER NOT NULL REFERENCES dataset_files(id) ON DELETE CASCADE,
  source_sha256      TEXT NOT NULL,
  target_format      TEXT NOT NULL DEFAULT 'glb',
  status             TEXT NOT NULL DEFAULT 'Pending',
  converter          TEXT NOT NULL,
  converter_version  TEXT NOT NULL,
  pipeline_version   TEXT NOT NULL,
  cache_key          TEXT NOT NULL UNIQUE,
  stored_name        TEXT,
  output_sha256      TEXT,
  output_size        INTEGER,
  error_message      TEXT,
  requested_by       INTEGER REFERENCES users(id),
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at       TEXT
);

CREATE TABLE IF NOT EXISTS workflow_templates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS workflow_steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id INTEGER NOT NULL REFERENCES workflow_templates(id) ON DELETE CASCADE,
  step_order  INTEGER NOT NULL,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL,
  UNIQUE(template_id, step_order)
);

CREATE TABLE IF NOT EXISTS workflow_instances (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id       INTEGER NOT NULL REFERENCES workflow_templates(id),
  item_revision_id  INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  status            TEXT NOT NULL DEFAULT 'Active',
  current_step      INTEGER NOT NULL DEFAULT 1,
  started_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  started_at        TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at      TEXT
);

CREATE TABLE IF NOT EXISTS workflow_tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  instance_id   INTEGER NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
  step_order    INTEGER NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'Pending',
  assignee_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  comment       TEXT NOT NULL DEFAULT '',
  decided_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflow_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES workflow_tasks(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decision TEXT NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflow_task_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id       INTEGER NOT NULL REFERENCES workflow_tasks(id) ON DELETE CASCADE,
  event_type    TEXT NOT NULL,
  from_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  to_user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note          TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflow_step_transitions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id   INTEGER NOT NULL REFERENCES workflow_templates(id) ON DELETE CASCADE,
  from_step     INTEGER NOT NULL,
  on_decision   TEXT NOT NULL,
  to_step       INTEGER,
  UNIQUE(template_id, from_step, on_decision)
);

CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id TEXT UNIQUE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'Medium',
  status TEXT NOT NULL DEFAULT 'Draft',
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS change_items (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id              INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  item_revision_id       INTEGER NOT NULL REFERENCES item_revisions(id),
  relation_type          TEXT NOT NULL,
  disposition            TEXT NOT NULL DEFAULT '',
  implementation_status  TEXT NOT NULL DEFAULT 'Not Started',
  new_revision_id        INTEGER REFERENCES item_revisions(id) ON DELETE SET NULL,
  implemented_at         TEXT,
  UNIQUE(change_id, item_revision_id, relation_type)
);

CREATE TABLE IF NOT EXISTS change_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  decision TEXT,
  comment TEXT NOT NULL DEFAULT '',
  decided_at TEXT,
  UNIQUE(change_id, sequence)
);

CREATE TABLE IF NOT EXISTS requirements (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  req_id       TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  type         TEXT NOT NULL DEFAULT 'Functional',
  status       TEXT NOT NULL DEFAULT 'Draft',
  priority     TEXT NOT NULL DEFAULT 'Should',
  revision     TEXT NOT NULL DEFAULT 'A',
  parent_id    INTEGER REFERENCES requirements(id) ON DELETE SET NULL,
  owner_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at  TEXT
);

CREATE TABLE IF NOT EXISTS requirement_links (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  requirement_id  INTEGER NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  target_type     TEXT NOT NULL,
  target_id       INTEGER NOT NULL,
  relation        TEXT NOT NULL DEFAULT 'Related',
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(requirement_id, target_type, target_id, relation)
);

CREATE TABLE IF NOT EXISTS requirement_baselines (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  baseline_id  TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS requirement_baseline_items (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  baseline_id     INTEGER NOT NULL REFERENCES requirement_baselines(id) ON DELETE CASCADE,
  requirement_id  INTEGER NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  req_id          TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  type            TEXT NOT NULL,
  status          TEXT NOT NULL,
  priority        TEXT NOT NULL,
  revision        TEXT NOT NULL,
  UNIQUE(baseline_id, requirement_id)
);

CREATE TABLE IF NOT EXISTS verification_records (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  requirement_id      INTEGER NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  method              TEXT NOT NULL DEFAULT 'Test',
  status              TEXT NOT NULL DEFAULT 'Not Verified',
  evidence_dataset_id INTEGER REFERENCES datasets(id) ON DELETE SET NULL,
  notes               TEXT NOT NULL DEFAULT '',
  verified_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verified_at         TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS object_links (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source_type  TEXT NOT NULL,
  source_id    INTEGER NOT NULL,
  target_type  TEXT NOT NULL,
  target_id    INTEGER NOT NULL,
  relation     TEXT NOT NULL DEFAULT 'Related',
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source_type, source_id, target_type, target_id, relation)
);

CREATE TABLE IF NOT EXISTS quality_records (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  quality_id   TEXT NOT NULL UNIQUE,
  type         TEXT NOT NULL DEFAULT 'Nonconformance',
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  severity     TEXT NOT NULL DEFAULT 'Medium',
  priority     TEXT NOT NULL DEFAULT 'Medium',
  status       TEXT NOT NULL DEFAULT 'Open',
  root_cause   TEXT NOT NULL DEFAULT '',
  disposition  TEXT NOT NULL DEFAULT '',
  project_id   INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  owner_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  closed_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at    TEXT
);

CREATE TABLE IF NOT EXISTS quality_actions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  quality_id    INTEGER NOT NULL REFERENCES quality_records(id) ON DELETE CASCADE,
  action_type   TEXT NOT NULL,
  description   TEXT NOT NULL,
  owner_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_date      TEXT,
  status        TEXT NOT NULL DEFAULT 'Open',
  completed_at  TEXT,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fmea_analyses (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fmea_id      TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  project_id   INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  owner_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'Draft',
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fmea_entries (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  fmea_id             INTEGER NOT NULL REFERENCES fmea_analyses(id) ON DELETE CASCADE,
  item_function       TEXT NOT NULL,
  failure_mode        TEXT NOT NULL,
  failure_effect      TEXT NOT NULL DEFAULT '',
  failure_cause       TEXT NOT NULL DEFAULT '',
  current_controls    TEXT NOT NULL DEFAULT '',
  severity            INTEGER NOT NULL,
  occurrence          INTEGER NOT NULL,
  detection           INTEGER NOT NULL,
  rpn                 INTEGER NOT NULL,
  revised_severity    INTEGER,
  revised_occurrence  INTEGER,
  revised_detection   INTEGER,
  revised_rpn         INTEGER,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fmea_actions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id      INTEGER NOT NULL REFERENCES fmea_entries(id) ON DELETE CASCADE,
  action        TEXT NOT NULL,
  owner_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_date      TEXT,
  status        TEXT NOT NULL DEFAULT 'Open',
  completed_at  TEXT,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS compliance_records (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  compliance_id  TEXT NOT NULL UNIQUE,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  authority      TEXT NOT NULL DEFAULT '',
  revision       TEXT NOT NULL DEFAULT '',
  applicability  TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'Active',
  owner_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_revisions_item ON item_revisions(item_id);
CREATE INDEX IF NOT EXISTS idx_bom_parent ON bom_lines(parent_revision_id);
CREATE INDEX IF NOT EXISTS idx_bom_child ON bom_lines(child_revision_id);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_events(entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_dataset_files_dataset ON dataset_files(dataset_id, version);
CREATE INDEX IF NOT EXISTS idx_dataset_files_sha ON dataset_files(sha256);
CREATE INDEX IF NOT EXISTS idx_model_derivatives_source ON model_derivatives(source_file_id, status);
CREATE INDEX IF NOT EXISTS idx_workflow_instances_revision ON workflow_instances(item_revision_id, status);
CREATE INDEX IF NOT EXISTS idx_workflow_tasks_instance ON workflow_tasks(instance_id, step_order);
CREATE INDEX IF NOT EXISTS idx_workflow_tasks_status ON workflow_tasks(status, role);
CREATE INDEX IF NOT EXISTS idx_workflow_decisions_task ON workflow_decisions(task_id, created_at);
CREATE TABLE IF NOT EXISTS groups (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_groups (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, group_id)
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'Member',
  added_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS acl_entries (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  object_type    TEXT NOT NULL,
  object_id      INTEGER NOT NULL,
  principal_type TEXT NOT NULL,
  principal_id   TEXT NOT NULL,
  permission     TEXT NOT NULL,
  granted_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(object_type, object_id, principal_type, principal_id, permission)
);

CREATE INDEX IF NOT EXISTS idx_change_items_change ON change_items(change_id, relation_type);
CREATE INDEX IF NOT EXISTS idx_change_reviews_assignee ON change_reviews(assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_changes_status ON changes(status, type);
CREATE INDEX IF NOT EXISTS idx_requirements_parent ON requirements(parent_id);
CREATE INDEX IF NOT EXISTS idx_requirements_status ON requirements(status, type);
CREATE INDEX IF NOT EXISTS idx_requirement_links_requirement ON requirement_links(requirement_id, target_type);
CREATE INDEX IF NOT EXISTS idx_requirement_links_target ON requirement_links(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_requirement_baseline_items_baseline ON requirement_baseline_items(baseline_id);
CREATE INDEX IF NOT EXISTS idx_verification_records_requirement ON verification_records(requirement_id, status);
CREATE INDEX IF NOT EXISTS idx_workflow_task_events_task ON workflow_task_events(task_id, created_at);
CREATE INDEX IF NOT EXISTS idx_workflow_step_transitions_lookup ON workflow_step_transitions(template_id, from_step, on_decision);
CREATE INDEX IF NOT EXISTS idx_user_groups_group ON user_groups(group_id);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_acl_entries_object ON acl_entries(object_type, object_id);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_predecessor ON task_dependencies(predecessor_task_id, successor_task_id);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_successor ON task_dependencies(successor_task_id, predecessor_task_id);
CREATE INDEX IF NOT EXISTS idx_object_links_source ON object_links(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_object_links_target ON object_links(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_quality_records_status ON quality_records(status, type);
CREATE INDEX IF NOT EXISTS idx_quality_actions_quality ON quality_actions(quality_id, status);
CREATE INDEX IF NOT EXISTS idx_fmea_entries_fmea ON fmea_entries(fmea_id);
CREATE INDEX IF NOT EXISTS idx_fmea_actions_entry ON fmea_actions(entry_id, status);
CREATE INDEX IF NOT EXISTS idx_compliance_records_status ON compliance_records(status);

CREATE TABLE IF NOT EXISTS work_centers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  department   TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL DEFAULT '',
  active       INTEGER NOT NULL DEFAULT 1,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS process_plans (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  process_id        TEXT NOT NULL UNIQUE,
  item_revision_id  INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'Draft',
  owner_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS process_operations (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  process_plan_id       INTEGER NOT NULL REFERENCES process_plans(id) ON DELETE CASCADE,
  sequence              INTEGER NOT NULL,
  name                  TEXT NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  work_center_id        INTEGER REFERENCES work_centers(id) ON DELETE SET NULL,
  standard_time_minutes REAL NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(process_plan_id, sequence)
);

CREATE TABLE IF NOT EXISTS mbom_lines (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_revision_id   INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  child_revision_id    INTEGER NOT NULL REFERENCES item_revisions(id),
  quantity             REAL NOT NULL DEFAULT 1,
  find_number          TEXT NOT NULL DEFAULT '',
  sequence             INTEGER NOT NULL DEFAULT 0,
  operation_id         INTEGER REFERENCES process_operations(id) ON DELETE SET NULL,
  source_bom_line_id   INTEGER REFERENCES bom_lines(id) ON DELETE SET NULL,
  notes                TEXT NOT NULL DEFAULT '',
  created_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mbom_lines_parent ON mbom_lines(parent_revision_id);
CREATE INDEX IF NOT EXISTS idx_mbom_lines_child ON mbom_lines(child_revision_id);
CREATE INDEX IF NOT EXISTS idx_mbom_lines_source ON mbom_lines(source_bom_line_id);
CREATE INDEX IF NOT EXISTS idx_process_plans_revision ON process_plans(item_revision_id);
CREATE INDEX IF NOT EXISTS idx_process_operations_plan ON process_operations(process_plan_id, sequence);
CREATE INDEX IF NOT EXISTS idx_work_centers_active ON work_centers(active);

CREATE TABLE IF NOT EXISTS suppliers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id   TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'Prospective',
  description   TEXT NOT NULL DEFAULT '',
  contact_name  TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL DEFAULT '',
  phone         TEXT NOT NULL DEFAULT '',
  website       TEXT NOT NULL DEFAULT '',
  country       TEXT NOT NULL DEFAULT '',
  preferred     INTEGER NOT NULL DEFAULT 0,
  project_id    INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  owner_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS supplier_parts (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id              INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  item_id                  INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  item_revision_id         INTEGER REFERENCES item_revisions(id) ON DELETE SET NULL,
  supplier_part_number     TEXT NOT NULL DEFAULT '',
  manufacturer_part_number TEXT NOT NULL DEFAULT '',
  approved                 INTEGER NOT NULL DEFAULT 0,
  preferred                INTEGER NOT NULL DEFAULT 0,
  min_order_quantity       REAL NOT NULL DEFAULT 1,
  lead_time_days           INTEGER NOT NULL DEFAULT 0,
  effective_from           TEXT,
  effective_to             TEXT,
  sourcing_status          TEXT NOT NULL DEFAULT 'Active',
  notes                    TEXT NOT NULL DEFAULT '',
  created_by               INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at               TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at                TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS supplier_quotes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id          TEXT NOT NULL UNIQUE,
  supplier_part_id  INTEGER NOT NULL REFERENCES supplier_parts(id) ON DELETE CASCADE,
  currency          TEXT NOT NULL,
  reference         TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'Draft',
  valid_from        TEXT,
  valid_to          TEXT,
  dataset_id        INTEGER REFERENCES datasets(id) ON DELETE SET NULL,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS quote_breaks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id      INTEGER NOT NULL REFERENCES supplier_quotes(id) ON DELETE CASCADE,
  min_quantity  REAL NOT NULL,
  unit_cost     REAL NOT NULL,
  UNIQUE(quote_id, min_quantity)
);

CREATE TABLE IF NOT EXISTS sourcing_selections (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  item_revision_id  INTEGER NOT NULL UNIQUE REFERENCES item_revisions(id) ON DELETE CASCADE,
  quote_id          INTEGER NOT NULL REFERENCES supplier_quotes(id),
  selected_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  selected_at       TEXT NOT NULL DEFAULT (datetime('now')),
  notes             TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cost_records (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  item_revision_id  INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  category          TEXT NOT NULL,
  amount            REAL NOT NULL,
  currency          TEXT NOT NULL,
  effective_from    TEXT,
  effective_to      TEXT,
  notes             TEXT NOT NULL DEFAULT '',
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cost_snapshots (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id       TEXT NOT NULL UNIQUE,
  item_revision_id  INTEGER NOT NULL REFERENCES item_revisions(id) ON DELETE CASCADE,
  method            TEXT NOT NULL,
  quantity          REAL NOT NULL,
  as_of_date        TEXT NOT NULL,
  currency          TEXT,
  total             REAL,
  completeness      TEXT NOT NULL,
  breakdown_json    TEXT NOT NULL,
  warnings_json     TEXT NOT NULL,
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_suppliers_status ON suppliers(status);
CREATE INDEX IF NOT EXISTS idx_supplier_parts_supplier ON supplier_parts(supplier_id);
CREATE INDEX IF NOT EXISTS idx_supplier_parts_item ON supplier_parts(item_id, item_revision_id);
CREATE INDEX IF NOT EXISTS idx_supplier_quotes_part ON supplier_quotes(supplier_part_id, status);
CREATE INDEX IF NOT EXISTS idx_quote_breaks_quote ON quote_breaks(quote_id, min_quantity);
CREATE INDEX IF NOT EXISTS idx_cost_records_revision ON cost_records(item_revision_id, category);
CREATE INDEX IF NOT EXISTS idx_cost_snapshots_revision ON cost_snapshots(item_revision_id, created_at);
`);

const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
const itemColumns = columns('items');
if (!itemColumns.has('created_at')) db.exec("ALTER TABLE items ADD COLUMN created_at TEXT NOT NULL DEFAULT '2026-08-19 00:00:00'");
if (!itemColumns.has('updated_at')) db.exec("ALTER TABLE items ADD COLUMN updated_at TEXT NOT NULL DEFAULT '2026-08-19 00:00:00'");
const revisionColumns = columns('item_revisions');
if (!revisionColumns.has('version')) db.exec('ALTER TABLE item_revisions ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
if (!revisionColumns.has('reserved_by')) db.exec('ALTER TABLE item_revisions ADD COLUMN reserved_by INTEGER REFERENCES users(id)');
if (!revisionColumns.has('reserved_at')) db.exec('ALTER TABLE item_revisions ADD COLUMN reserved_at TEXT');
const datasetColumns = columns('datasets');
if (!datasetColumns.has('cad_role')) db.exec("ALTER TABLE datasets ADD COLUMN cad_role TEXT NOT NULL DEFAULT 'General'");
if (!datasetColumns.has('relation_type')) db.exec("ALTER TABLE datasets ADD COLUMN relation_type TEXT NOT NULL DEFAULT 'IMAN_specification'");
if (!datasetColumns.has('source_dataset_id')) db.exec('ALTER TABLE datasets ADD COLUMN source_dataset_id INTEGER REFERENCES datasets(id)');
db.exec(`UPDATE datasets SET cad_role=CASE
  WHEN lower(named_reference) GLOB '*.glb' OR lower(named_reference) GLOB '*.gltf' OR lower(named_reference) GLOB '*.jt' THEN 'Visualization'
  WHEN kind='CAD Model' THEN 'Authoring' ELSE 'General' END
  WHERE cad_role='General';
  UPDATE datasets SET relation_type=CASE WHEN cad_role='Visualization' THEN 'IMAN_Rendering' ELSE 'IMAN_specification' END WHERE kind='CAD Model';`);
const changeColumns = columns('changes');
if (!changeColumns.has('reason')) db.exec("ALTER TABLE changes ADD COLUMN reason TEXT NOT NULL DEFAULT ''");
if (!changeColumns.has('owner_id')) db.exec('ALTER TABLE changes ADD COLUMN owner_id INTEGER REFERENCES users(id)');
if (!changeColumns.has('completed_at')) db.exec('ALTER TABLE changes ADD COLUMN completed_at TEXT');
if (!changeColumns.has('closed_by')) db.exec('ALTER TABLE changes ADD COLUMN closed_by INTEGER REFERENCES users(id)');
if (!changeColumns.has('closed_at')) db.exec('ALTER TABLE changes ADD COLUMN closed_at TEXT');
if (changeColumns.has('owner')) db.exec("UPDATE changes SET owner_id=(SELECT id FROM users WHERE username=changes.owner) WHERE owner_id IS NULL");
const changeItemColumns = columns('change_items');
if (!changeItemColumns.has('relation_type')) db.exec("ALTER TABLE change_items ADD COLUMN relation_type TEXT NOT NULL DEFAULT 'Affected'");
if (!changeItemColumns.has('disposition')) db.exec("ALTER TABLE change_items ADD COLUMN disposition TEXT NOT NULL DEFAULT ''");
if (!changeItemColumns.has('implementation_status')) db.exec("ALTER TABLE change_items ADD COLUMN implementation_status TEXT NOT NULL DEFAULT 'Not Started'");
if (!changeItemColumns.has('new_revision_id')) db.exec('ALTER TABLE change_items ADD COLUMN new_revision_id INTEGER REFERENCES item_revisions(id)');
if (!changeItemColumns.has('implemented_at')) db.exec('ALTER TABLE change_items ADD COLUMN implemented_at TEXT');
if (changeItemColumns.has('role')) db.exec("UPDATE change_items SET relation_type=role WHERE role<>''");
const workflowTaskColumns = columns('workflow_tasks');
if (!workflowTaskColumns.has('due_date')) db.exec('ALTER TABLE workflow_tasks ADD COLUMN due_date TEXT');
const taskColumns = columns('tasks');
if (!taskColumns.has('task_id')) db.exec('ALTER TABLE tasks ADD COLUMN task_id TEXT');
if (!taskColumns.has('project_id')) db.exec('ALTER TABLE tasks ADD COLUMN project_id INTEGER REFERENCES projects(id)');
if (!taskColumns.has('assignee_id')) db.exec('ALTER TABLE tasks ADD COLUMN assignee_id INTEGER REFERENCES users(id)');
if (!taskColumns.has('start_date')) db.exec("ALTER TABLE tasks ADD COLUMN start_date TEXT NOT NULL DEFAULT ''");
if (!taskColumns.has('progress')) db.exec('ALTER TABLE tasks ADD COLUMN progress INTEGER NOT NULL DEFAULT 0');
if (!taskColumns.has('milestone')) db.exec('ALTER TABLE tasks ADD COLUMN milestone INTEGER NOT NULL DEFAULT 0');
if (!taskColumns.has('priority')) db.exec("ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'Medium'");
if (!taskColumns.has('created_at')) db.exec("ALTER TABLE tasks ADD COLUMN created_at TEXT NOT NULL DEFAULT '2026-08-19 00:00:00'");
if (!taskColumns.has('updated_at')) db.exec("ALTER TABLE tasks ADD COLUMN updated_at TEXT NOT NULL DEFAULT '2026-08-19 00:00:00'");
if (!taskColumns.has('archived_at')) db.exec('ALTER TABLE tasks ADD COLUMN archived_at TEXT');
db.exec(`UPDATE tasks SET task_id = 'TASK-LEGACY-' || printf('%05d', id) WHERE task_id IS NULL OR task_id = '';
  UPDATE tasks SET assignee_id = (SELECT id FROM users WHERE username = tasks.owner) WHERE assignee_id IS NULL AND owner != '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_task_id ON tasks(task_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, archived_at);
  CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status);
  CREATE INDEX IF NOT EXISTS idx_tasks_dates ON tasks(start_date, due_date);`);
const userColumns = columns('users');
if (!userColumns.has('active')) db.exec('ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
const workCenterColumns = columns('work_centers');
if (!workCenterColumns.has('labor_rate_per_hour')) db.exec('ALTER TABLE work_centers ADD COLUMN labor_rate_per_hour REAL NOT NULL DEFAULT 0');
if (!workCenterColumns.has('machine_rate_per_hour')) db.exec('ALTER TABLE work_centers ADD COLUMN machine_rate_per_hour REAL NOT NULL DEFAULT 0');
if (!workCenterColumns.has('overhead_rate_per_hour')) db.exec('ALTER TABLE work_centers ADD COLUMN overhead_rate_per_hour REAL NOT NULL DEFAULT 0');
if (!workCenterColumns.has('currency')) db.exec("ALTER TABLE work_centers ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'");
const processOperationColumns = columns('process_operations');
if (!processOperationColumns.has('setup_minutes')) db.exec('ALTER TABLE process_operations ADD COLUMN setup_minutes REAL NOT NULL DEFAULT 0');
if (!processOperationColumns.has('run_minutes_per_unit')) db.exec('ALTER TABLE process_operations ADD COLUMN run_minutes_per_unit REAL NOT NULL DEFAULT 0');
db.prepare('INSERT OR IGNORE INTO schema_migrations (version) VALUES (1)').run();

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

  const template = db.prepare(
    'INSERT INTO workflow_templates (name, description) VALUES (?, ?)'
  ).run('Engineering Release', 'Author sign-off, engineering review, quality review, then release.');
  const insertStep = db.prepare(
    'INSERT INTO workflow_steps (template_id, step_order, name, role) VALUES (?, ?, ?, ?)'
  );
  insertStep.run(template.lastInsertRowid, 1, 'Author', 'Designer');
  insertStep.run(template.lastInsertRowid, 2, 'Engineering', 'Engineer');
  insertStep.run(template.lastInsertRowid, 3, 'Quality', 'Manager');
  insertStep.run(template.lastInsertRowid, 4, 'Release', 'Manager');

}

seed();

function ensureWorkflowTemplate() {
  if (db.prepare('SELECT id FROM workflow_templates WHERE name = ?').get('Engineering Release')) return;
  const template = db.prepare('INSERT INTO workflow_templates (name, description) VALUES (?, ?)')
    .run('Engineering Release', 'Author sign-off, engineering review, quality review, then release.');
  const insert = db.prepare('INSERT INTO workflow_steps (template_id, step_order, name, role) VALUES (?, ?, ?, ?)');
  insert.run(template.lastInsertRowid, 1, 'Author', 'Designer');
  insert.run(template.lastInsertRowid, 2, 'Engineering', 'Engineer');
  insert.run(template.lastInsertRowid, 3, 'Quality', 'Manager');
  insert.run(template.lastInsertRowid, 4, 'Release', 'Manager');
}

ensureWorkflowTemplate();

function ensureWorkflowBranching() {
  const template = db.prepare('SELECT id FROM workflow_templates WHERE name = ?').get('Engineering Release');
  if (!template) return;
  if (!db.prepare('SELECT id FROM workflow_steps WHERE template_id = ? AND step_order = 5').get(template.id)) {
    db.prepare('INSERT INTO workflow_steps (template_id, step_order, name, role) VALUES (?, 5, ?, ?)').run(template.id, 'Rework Notice', 'Designer');
  }
  const insertTransition = db.prepare('INSERT OR IGNORE INTO workflow_step_transitions (template_id, from_step, on_decision, to_step) VALUES (?, ?, ?, ?)');
  const transitions = [
    [1, 'approve', 2], [1, 'reject', null], [1, 'rework', null],
    [2, 'approve', 3], [2, 'reject', null], [2, 'rework', 5],
    [3, 'approve', 4], [3, 'reject', null], [3, 'rework', 5],
    [4, 'approve', null], [4, 'reject', null], [4, 'rework', 5],
    [5, 'approve', 2], [5, 'reject', null], [5, 'rework', null]
  ];
  for (const [fromStep, onDecision, toStep] of transitions) insertTransition.run(template.id, fromStep, onDecision, toStep);
}

ensureWorkflowBranching();

function ensureWorkflowUsers() {
  const insert = db.prepare('INSERT OR IGNORE INTO users (username, password, display_name, group_name, role) VALUES (?, ?, ?, ?, ?)');
  insert.run('engineer', hashPassword('password'), 'Erin Engineer', 'Engineering', 'Engineer');
  insert.run('manager', hashPassword('password'), 'Morgan Manager', 'Management', 'Manager');
}

ensureWorkflowUsers();

function ensureAdminUser() {
  db.prepare('INSERT OR IGNORE INTO users (username, password, display_name, group_name, role) VALUES (?, ?, ?, ?, ?)')
    .run('admin', hashPassword('password'), 'Alex Admin', 'IT', 'Administrator');
}

ensureAdminUser();

function ensureGroups() {
  const insertGroup = db.prepare('INSERT OR IGNORE INTO groups (name, description) VALUES (?, ?)');
  const groupNames = db.prepare('SELECT DISTINCT group_name FROM users WHERE group_name IS NOT NULL AND group_name <> \'\'').all().map((r) => r.group_name);
  for (const name of groupNames) insertGroup.run(name, `Migrated from legacy group_name '${name}'`);
  const insertMembership = db.prepare('INSERT OR IGNORE INTO user_groups (user_id, group_id) VALUES (?, ?)');
  const users = db.prepare('SELECT id, group_name FROM users WHERE group_name IS NOT NULL AND group_name <> \'\'').all();
  for (const user of users) {
    const group = db.prepare('SELECT id FROM groups WHERE name = ?').get(user.group_name);
    if (group) insertMembership.run(user.id, group.id);
  }
}

ensureGroups();

function ensureScheduleProject() {
  db.exec(`UPDATE tasks SET task_id = 'TASK-LEGACY-' || printf('%05d', id) WHERE task_id IS NULL OR task_id = '';
    UPDATE tasks SET assignee_id = (SELECT id FROM users WHERE username = tasks.owner) WHERE assignee_id IS NULL AND owner != '';`);
  const existing = db.prepare('SELECT id FROM projects LIMIT 1').get();
  if (existing) {
    db.prepare('UPDATE tasks SET project_id = ? WHERE project_id IS NULL').run(existing.id);
    return;
  }
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const project = db.prepare(`INSERT INTO projects (project_id, name, description, owner_id)
    VALUES ('PRJ-00001', 'Electric Drive Release', 'Electric drive platform release schedule.', ?)`).run(ownerId);
  db.prepare(`UPDATE tasks SET project_id = ?, start_date = CASE id WHEN 1 THEN '2026-08-17' WHEN 2 THEN '2026-08-20' WHEN 3 THEN '2026-08-25' ELSE '2026-08-28' END,
    due_date = CASE id WHEN 1 THEN '2026-08-18' WHEN 2 THEN '2026-08-28' WHEN 3 THEN '2026-09-02' ELSE '2026-09-07' END,
    progress = CASE status WHEN 'In Progress' THEN 45 ELSE 0 END WHERE project_id IS NULL`).run(project.lastInsertRowid);
}

ensureScheduleProject();

function ensureChanges() {
  if (db.prepare('SELECT id FROM changes LIMIT 1').get()) return;
  const revisionFor = (itemId) => db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id = r.item_id
    WHERE i.item_id = ? ORDER BY r.revision DESC LIMIT 1`).get(itemId)?.id;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const insertChange = db.prepare('INSERT INTO changes (change_id, type, title, description, priority, status, owner_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insertChangeItem = db.prepare('INSERT INTO change_items (change_id, item_revision_id, relation_type) VALUES (?, ?, ?)');
  const seeds = [
    ['CR-00428', 'Change Request', 'Gearmotor cooling update', 'Add a cooling fan to the gearmotor assembly to reduce thermal load.', 'High', 'In Review', '000746'],
    ['CN-00391', 'Change Notice', 'Torque arm material', 'Switch the torque arm to a higher-strength alloy.', 'Medium', 'Draft', '000970'],
    ['PR-00184', 'Problem Report', 'Drawing correction', 'Gearmotor specification drawing has an incorrect tolerance callout.', 'Low', 'Draft', '000811']
  ];
  for (const [changeId, type, title, description, priority, status, itemId] of seeds) {
    const created = insertChange.run(changeId, type, title, description, priority, status === 'In Review' ? 'Open' : status, ownerId, ownerId);
    const revisionId = revisionFor(itemId);
    if (revisionId) insertChangeItem.run(created.lastInsertRowid, revisionId, 'Affected');
  }
}

ensureChanges();

function ensureRequirements() {
  if (db.prepare('SELECT id FROM requirements LIMIT 1').get()) return;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const insertReq = db.prepare(`INSERT INTO requirements (req_id, title, description, type, status, priority, revision, parent_id, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const seeds = [
    ['REQ-1020', 'Product requirements', 'Top-level requirement grouping the electric drive platform scope.', 'Functional', 'Approved', 'Must', 'B', null],
    ['REQ-1024', 'Operating temperature', 'The assembly shall operate continuously between −20 °C and 80 °C.', 'Performance', 'Approved', 'Must', 'B', 'REQ-1020'],
    ['REQ-1025', 'Output torque', 'The rated output torque shall be no less than 450 Nm.', 'Performance', 'Approved', 'Must', 'B', 'REQ-1020'],
    ['REQ-1028', 'Ingress protection', 'The enclosure shall meet IP65 ingress protection requirements.', 'Constraint', 'Approved', 'Must', 'B', 'REQ-1020'],
    ['REQ-1031', 'Service interval', 'The first service interval shall be at least 10,000 operating hours.', 'Functional', 'Approved', 'Should', 'B', 'REQ-1020'],
    ['REQ-1036', 'Acoustic emissions', 'Sound pressure shall remain below 72 dBA at rated load.', 'Performance', 'Draft', 'Should', 'A', 'REQ-1020']
  ];
  const ids = {};
  for (const [reqId, title, description, type, status, priority, revision, parentReqId] of seeds) {
    const created = insertReq.run(reqId, title, description, type, status, priority, revision, parentReqId ? ids[parentReqId] : null, ownerId, ownerId);
    ids[reqId] = Number(created.lastInsertRowid);
  }
  const gearmotorRev = db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id = r.item_id
    WHERE i.item_id = '000746' ORDER BY r.revision DESC LIMIT 1`).get()?.id;
  if (gearmotorRev) {
    db.prepare('INSERT INTO requirement_links (requirement_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(ids['REQ-1025'], 'Item', gearmotorRev, 'Satisfies', ownerId);
  }
  db.prepare(`INSERT INTO verification_records (requirement_id, method, status, notes, verified_by, verified_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(ids['REQ-1024'], 'Test', 'Passed', 'Thermal chamber test TC-04 confirmed range.', ownerId, '2026-08-15 00:00:00');
  db.prepare(`INSERT INTO verification_records (requirement_id, method, status, notes) VALUES (?, ?, ?, ?)`)
    .run(ids['REQ-1025'], 'Test', 'In Progress', 'Dynamometer test scheduled.');
}

ensureRequirements();

function ensureQuality() {
  if (db.prepare('SELECT id FROM quality_records LIMIT 1').get()) return;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const req1028 = db.prepare("SELECT id FROM requirements WHERE req_id='REQ-1028'").get()?.id;
  if (req1028 && !db.prepare('SELECT id FROM verification_records WHERE requirement_id=? AND status=?').get(req1028, 'Failed')) {
    db.prepare(`INSERT INTO verification_records (requirement_id, method, status, notes, verified_by, verified_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(req1028, 'Inspection', 'Failed', 'Enclosure seal failed IP65 water ingress test at 15 minutes.', ownerId, '2026-08-17 00:00:00');
  }
  const gearmotorRev = db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = '000746' ORDER BY r.revision DESC LIMIT 1`).get()?.id;
  const cr00428 = db.prepare("SELECT id FROM changes WHERE change_id='CR-00428'").get()?.id;
  const created = db.prepare(`INSERT INTO quality_records (quality_id, type, title, description, severity, priority, status, root_cause, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('QR-00001', 'Nonconformance', 'Enclosure seal fails IP65 ingress test',
    'Gearmotor enclosure gasket allows water ingress before the 30-minute IP65 threshold.', 'High', 'High', 'Corrective Action',
    'Gasket compression spec was not updated after the enclosure redesign; as-built compression is 12% below the sealing requirement.', ownerId, ownerId);
  const qualityId = Number(created.lastInsertRowid);
  if (req1028) db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run('Quality', qualityId, 'Requirement', req1028, 'Affects', ownerId);
  if (gearmotorRev) db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run('Quality', qualityId, 'Item', gearmotorRev, 'Affects', ownerId);
  if (cr00428) db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run('Quality', qualityId, 'Change', cr00428, 'ResolvedBy', ownerId);
  const insertAction = db.prepare(`INSERT INTO quality_actions (quality_id, action_type, description, owner_id, due_date, status, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  insertAction.run(qualityId, 'Containment', 'Quarantine affected enclosures on the production line pending gasket rework.', ownerId, '2026-08-18', 'Done', '2026-08-18 00:00:00');
  insertAction.run(qualityId, 'Corrective', 'Update gasket compression specification and revise the enclosure drawing.', ownerId, '2026-08-25', 'Open', null);
}

ensureQuality();

function ensureFmea() {
  if (db.prepare('SELECT id FROM fmea_analyses LIMIT 1').get()) return;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const gearmotorRev = db.prepare(`SELECT r.id FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = '000746' ORDER BY r.revision DESC LIMIT 1`).get()?.id;
  const created = db.prepare(`INSERT INTO fmea_analyses (fmea_id, title, description, owner_id, status, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .run('FMEA-00001', 'Gearmotor Main Assembly FMEA', 'Design FMEA for the gearmotor main assembly enclosure and drivetrain.', ownerId, 'Active', ownerId);
  const fmeaId = Number(created.lastInsertRowid);
  if (gearmotorRev) db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run('FMEA', fmeaId, 'Item', gearmotorRev, 'Analyzes', ownerId);
  const insertEntry = db.prepare(`INSERT INTO fmea_entries (fmea_id, item_function, failure_mode, failure_effect, failure_cause, current_controls, severity, occurrence, detection, rpn, revised_severity, revised_occurrence, revised_detection, revised_rpn)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const highRisk = insertEntry.run(fmeaId, 'Enclosure sealing', 'Gasket fails to maintain compression', 'Water ingress causes electrical short and motor failure',
    'Gasket compression spec below sealing requirement', 'Visual inspection at final assembly', 9, 6, 7, 9 * 6 * 7, 9, 2, 5, 9 * 2 * 5);
  insertEntry.run(fmeaId, 'Output shaft coupling', 'Coupling key shears under peak torque', 'Loss of drive, unplanned downtime',
    'Undersized key for peak torque spec', 'Torque limiter on drive input', 7, 3, 4, 7 * 3 * 4, null, null, null, null);
  insertEntry.run(fmeaId, 'Thermal management', 'Cooling fan bearing seizes', 'Overheating and thermal shutdown',
    'Bearing lubricant rated below ambient operating range', 'Thermal cutoff switch', 6, 4, 3, 6 * 4 * 3, null, null, null, null);
  db.prepare(`INSERT INTO fmea_actions (entry_id, action, owner_id, due_date, status, completed_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(Number(highRisk.lastInsertRowid), 'Revise gasket compression spec and add 100% seal test at final assembly.', ownerId, '2026-08-25', 'Done', '2026-08-24 00:00:00');
}

ensureFmea();

function ensureCompliance() {
  if (db.prepare('SELECT id FROM compliance_records LIMIT 1').get()) return;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const created = db.prepare(`INSERT INTO compliance_records (compliance_id, title, description, authority, revision, applicability, status, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('COMP-00001', 'IP65 Ingress Protection', 'Enclosure ingress protection obligations for outdoor-rated electric drive products.',
    'IEC 60529', '2013', 'Electric drive platform, outdoor variants', 'Active', ownerId, ownerId);
  const complianceId = Number(created.lastInsertRowid);
  const req1028 = db.prepare("SELECT id FROM requirements WHERE req_id='REQ-1028'").get()?.id;
  const req1024 = db.prepare("SELECT id FROM requirements WHERE req_id='REQ-1024'").get()?.id;
  const insertLink = db.prepare('INSERT INTO object_links (source_type, source_id, target_type, target_id, relation, created_by) VALUES (?, ?, ?, ?, ?, ?)');
  if (req1028) insertLink.run('Compliance', complianceId, 'Requirement', req1028, 'Obligation', ownerId);
  if (req1024) insertLink.run('Compliance', complianceId, 'Requirement', req1024, 'Obligation', ownerId);
  const spec811 = db.prepare(`SELECT d.id FROM datasets d JOIN item_revisions r ON r.id = d.item_revision_id JOIN items i ON i.id = r.item_id WHERE i.item_id = '000811' LIMIT 1`).get()?.id;
  if (spec811) insertLink.run('Compliance', complianceId, 'Dataset', spec811, 'Evidence', ownerId);
}

ensureCompliance();

function ensureMbom() {
  if (db.prepare('SELECT id FROM work_centers LIMIT 1').get()) return;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;
  const insertWc = db.prepare(`INSERT INTO work_centers (code, name, department, description, created_by) VALUES (?, ?, ?, ?, ?)`);
  const wcAssembly = insertWc.run('WC-ASM-01', 'Assembly Line 1', 'Assembly', 'Manual gearmotor sub-assembly station.', ownerId);
  const wcSeal = insertWc.run('WC-SEAL-01', 'Sealing Station', 'Assembly', 'Gasket seating and enclosure sealing.', ownerId);
  const wcTest = insertWc.run('WC-QC-01', 'Final Test', 'Quality', 'End-of-line functional and seal test.', ownerId);

  const gearmotorRev = db.prepare(`SELECT r.* FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = '000746' ORDER BY r.revision DESC LIMIT 1`).get();
  if (!gearmotorRev) return;

  const created = db.prepare(`INSERT INTO process_plans (process_id, item_revision_id, name, description, status, owner_id, created_by)
    VALUES ('PP-00001', ?, ?, ?, 'Released', ?, ?)`)
    .run(gearmotorRev.id, 'Gearmotor Main Assembly build sequence', 'Manufacturing sequence for assembling and sealing the gearmotor main assembly.', ownerId, ownerId);
  const planId = Number(created.lastInsertRowid);
  const insertOp = db.prepare(`INSERT INTO process_operations (process_plan_id, sequence, name, description, work_center_id, standard_time_minutes) VALUES (?, ?, ?, ?, ?, ?)`);
  const op10 = insertOp.run(planId, 10, 'Sub-assemble drivetrain', 'Install output shaft and gear train into the frame.', Number(wcAssembly.lastInsertRowid), 22);
  const op20 = insertOp.run(planId, 20, 'Seat enclosure gasket', 'Seat and compress the enclosure gasket to spec before closing the housing.', Number(wcSeal.lastInsertRowid), 8);
  insertOp.run(planId, 30, 'Final seal and function test', 'IP65 seal test and functional torque check.', Number(wcTest.lastInsertRowid), 15);

  const insertMbom = db.prepare(`INSERT INTO mbom_lines (parent_revision_id, child_revision_id, quantity, find_number, sequence, operation_id, source_bom_line_id, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const ebomLines = db.prepare('SELECT * FROM bom_lines WHERE parent_revision_id = ?').all(gearmotorRev.id);
  for (const line of ebomLines) {
    insertMbom.run(gearmotorRev.id, line.child_revision_id, line.quantity, line.find_number, 10, Number(op10.lastInsertRowid), line.id, '', ownerId);
  }
  const gasketItem = db.prepare(`INSERT INTO items (item_id, name, description, part_number, kind, created_at, updated_at)
    VALUES ('CONS-00001', 'Enclosure Gasket', 'Consumable enclosure sealing gasket, installed but not design-modeled.', 'GSK-000746', 'Part', datetime('now'), datetime('now'))`).run();
  const gasketRevId = db.prepare(`INSERT INTO item_revisions (item_id, revision, status, release_status, owner, part_category, material, make_or_buy)
    VALUES (?, 'A', 'Released', 'Released', 'ed', 'Consumable', 'Rubber', 'Buy')`).run(Number(gasketItem.lastInsertRowid)).lastInsertRowid;
  insertMbom.run(gearmotorRev.id, Number(gasketRevId), 1, '90', 20, Number(op20.lastInsertRowid), null, 'Manufacturing-only consumable: not part of the design BOM.', ownerId);
}

ensureMbom();

function ensureSuppliersAndCosting() {
  if (db.prepare('SELECT id FROM suppliers LIMIT 1').get()) return;
  const ownerId = db.prepare("SELECT id FROM users WHERE username='ed'").get()?.id;

  const rate = db.prepare('UPDATE work_centers SET labor_rate_per_hour=?, machine_rate_per_hour=?, overhead_rate_per_hour=?, currency=? WHERE code=?');
  rate.run(45, 20, 10, 'USD', 'WC-ASM-01');
  rate.run(40, 0, 8, 'USD', 'WC-SEAL-01');
  rate.run(50, 0, 12, 'USD', 'WC-QC-01');
  const time = db.prepare('UPDATE process_operations SET setup_minutes=?, run_minutes_per_unit=? WHERE process_plan_id=(SELECT id FROM process_plans WHERE process_id=?) AND sequence=?');
  time.run(15, 5, 'PP-00001', 10);
  time.run(5, 3, 'PP-00001', 20);
  time.run(2, 4, 'PP-00001', 30);

  const insertSupplier = db.prepare(`INSERT INTO suppliers (supplier_id, name, status, description, contact_name, email, phone, website, country, preferred, owner_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const sealTech = insertSupplier.run('SUP-00001', 'SealTech Ltd', 'Approved', 'Elastomer seals and gaskets manufacturer.', 'Priya Nair', 'sales@sealtech.example', '+64 9 555 0142', 'https://sealtech.example', 'New Zealand', 1, ownerId, ownerId);
  const globalSeals = insertSupplier.run('SUP-00002', 'Global Seals Inc', 'Approved', 'High-volume seal and gasket distributor.', 'Marcus Webb', 'quotes@globalseals.example', '+1 216 555 0110', 'https://globalseals.example', 'United States', 0, ownerId, ownerId);
  const altAlloys = insertSupplier.run('SUP-00003', 'AltAlloys Metals', 'Prospective', 'Prospective supplier for machined aluminum parts, not yet approved.', 'Jun Watanabe', 'jun@altalloys.example', '+81 3 5555 0199', '', 'Japan', 0, ownerId, ownerId);

  const gasketRev = db.prepare(`SELECT r.id, r.item_id AS item_pk FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = 'CONS-00001' ORDER BY r.revision DESC LIMIT 1`).get();
  const torqueArmPartRev = db.prepare(`SELECT r.id, r.item_id AS item_pk FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE i.item_id = '000971' ORDER BY r.revision DESC LIMIT 1`).get();

  const insertPart = db.prepare(`INSERT INTO supplier_parts (supplier_id, item_id, item_revision_id, supplier_part_number, manufacturer_part_number,
      approved, preferred, min_order_quantity, lead_time_days, sourcing_status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertQuote = db.prepare(`INSERT INTO supplier_quotes (quote_id, supplier_part_id, currency, reference, status, valid_from, valid_to, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertBreak = db.prepare('INSERT INTO quote_breaks (quote_id, min_quantity, unit_cost) VALUES (?, ?, ?)');

  if (gasketRev) {
    const sealTechPart = insertPart.run(Number(sealTech.lastInsertRowid), gasketRev.item_pk, gasketRev.id, 'ST-GSK-746', 'GSK-746-A', 1, 1, 10, 14, 'Active', 'Primary approved source for the enclosure gasket.', ownerId);
    const sealTechQuoteId = Number(insertQuote.run('', Number(sealTechPart.lastInsertRowid), 'USD', 'SealTech Q-2026-0731', 'Accepted', '2026-06-01', '2026-12-31', ownerId).lastInsertRowid);
    db.prepare('UPDATE supplier_quotes SET quote_id=? WHERE id=?').run(`Q-${String(sealTechQuoteId).padStart(5, '0')}`, sealTechQuoteId);
    insertBreak.run(sealTechQuoteId, 1, 2.5); insertBreak.run(sealTechQuoteId, 10, 2.1); insertBreak.run(sealTechQuoteId, 100, 1.8);

    const globalPart = insertPart.run(Number(globalSeals.lastInsertRowid), gasketRev.item_pk, gasketRev.id, 'GS-9981', '', 1, 0, 50, 21, 'Active', 'Alternate source, higher minimum order quantity.', ownerId);
    const globalQuoteId = Number(insertQuote.run('', Number(globalPart.lastInsertRowid), 'NZD', 'GlobalSeals RFQ-4471', 'Received', '2026-07-01', '2027-01-31', ownerId).lastInsertRowid);
    db.prepare('UPDATE supplier_quotes SET quote_id=? WHERE id=?').run(`Q-${String(globalQuoteId).padStart(5, '0')}`, globalQuoteId);
    insertBreak.run(globalQuoteId, 1, 1.75); insertBreak.run(globalQuoteId, 50, 1.4);

    db.prepare('INSERT INTO sourcing_selections (item_revision_id, quote_id, selected_by, notes) VALUES (?, ?, ?, ?)')
      .run(gasketRev.id, sealTechQuoteId, ownerId, 'SealTech selected: approved, preferred, and in-currency with process operation rates.');
  }

  if (torqueArmPartRev) {
    db.prepare(`INSERT INTO cost_records (item_revision_id, category, amount, currency, notes, created_by) VALUES (?, 'Manufactured Material', ?, ?, ?, ?)`)
      .run(torqueArmPartRev.id, 45.0, 'USD', 'Raw steel billet plus in-house machining material allowance.', ownerId);
    const altPart = insertPart.run(Number(altAlloys.lastInsertRowid), torqueArmPartRev.item_pk, torqueArmPartRev.id, 'AA-TA-745', '', 0, 0, 25, 35, 'Active', 'Not yet approved; quote for reference only.', ownerId);
    const altQuoteId = Number(insertQuote.run('', Number(altPart.lastInsertRowid), 'USD', 'AltAlloys budgetary quote', 'Received', '2026-05-01', '2026-11-30', ownerId).lastInsertRowid);
    db.prepare('UPDATE supplier_quotes SET quote_id=? WHERE id=?').run(`Q-${String(altQuoteId).padStart(5, '0')}`, altQuoteId);
    insertBreak.run(altQuoteId, 1, 38.0); insertBreak.run(altQuoteId, 25, 33.5);
  }
}

ensureSuppliersAndCosting();
