# Architecture

_This page describes this project's own design — not real Teamcenter's
internal architecture (which isn't public). Decisions are logged with their
rationale in [decisions/](decisions/)._

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Language | JavaScript (Node.js ≥ 22.5) | Uses the built-in `node:sqlite` module — no native deps |
| Backend framework | Express 4 | REST API at `/api/*`, static hosting for the SPA |
| Database | SQLite (`node:sqlite`, WAL mode) | Models Item/Revision/Dataset/BOM relations; see [ADR-0001](decisions/0001-tech-stack.md) |
| File storage | Private `data/vault/` directory with randomized names; metadata and versions in SQLite | Override with `TCX_VAULT_PATH`; originals are never publicly served |
| Frontend | Vanilla HTML/CSS/JS SPA, no build step | Mirrors the observed TC X shape: login page + home/welcome + scenario views |

## High-level components

- `server/index.js` — Express app entry, static serving, error handling.
- `server/db.js` — schema + seed data (owns the SQLite connection).
- `server/password.js` — password hashing shared by seed and auth.
- `server/routes/auth.js` — login / logout / me, bearer sessions in `sessions` table.
- `server/auth.js` — shared bearer-session authentication and role enforcement.
- `server/audit.js` — immutable application-level audit event recording.
- `server/routes/datasets.js` — authenticated dataset metadata, file versions,
  checksums, validated vault writes, previews and downloads.
- `server/routes/items.js` — searchable item APIs, revisions, lifecycle transitions,
  where-used traversal, and persistent BOM mutations.
- `server/routes/workflows.js` — templates, instances, role-routed inbox tasks,
  decisions and revision lifecycle integration.
- `server/routes/changes.js` — problem reports, change requests/notices,
  affected/solution revisions, structural impact and routed reviews.
- `server/routes/schedules.js` — projects and persistent schedule-task CRUD,
  filtering, assignments, calendar-date validation, dependency graphs and archival.
- `server/routes/requirements.js` — requirement CRUD/hierarchy, traceability
  links, baselines and verification coverage.
- `server/routes/admin.js` — enterprise users, groups, project membership and
  ACL grant/revoke.
- `server/acl.js` — centralized `hasObjectAccess(user, objectType, objectId,
  permission)`; every ACL-aware route calls this instead of hard-coding role
  checks.
- `server/links.js` — the generalized polymorphic link model
  (`object_links`) shared by Quality, FMEA and Compliance; mirrors
  `requirement_links`' shape and conventions.
- `server/routes/quality.js`, `server/routes/fmea.js`,
  `server/routes/compliance.js` — quality records with corrective/
  containment/preventive actions and closure gating; FMEA with
  server-calculated RPN and revised risk; compliance records that map
  Requirements as obligations and compute coverage/gap rollups.
- `server/routes/mbom.js` — manufacturing BOM lines nested under an item
  revision (distinct from EBOM `bom_lines`, with EBOM-seeding and an
  EBOM/MBOM compare), process plans and their sequenced operations, and
  shared work-center master data (including labor/machine/overhead rates).
- `server/costing.js` — the centralized costing engine: quantity-break
  selection, purchased/manufactured leaf cost, process-operation cost from
  work-center rates, and recursive EBOM/MBOM roll-up with currency-safe
  totals. No route file computes cost itself; every costing endpoint calls
  into this module.
- `server/routes/suppliers.js` — supplier master data, supplier-part
  relationships, historical quotes with quantity breaks, and per-revision
  sourcing selection.
- `server/routes/costing.js` — manual cost records, EBOM/MBOM cost
  calculation and comparison, immutable cost snapshots and snapshot
  comparison, and change cost-impact.
- `public/` — the SPA, including a dependency-free SVG/HTML Gantt renderer that
  edits the same schedule-task API used by List and the status-column Board.

## Data model mapping

How this project's schema maps to the concepts in
[Teamcenter Concepts](02-teamcenter-concepts.md):

| Teamcenter concept | This project's implementation |
|---|---|
| Item / Item Revision | `items` + `item_revisions` tables (revision labels A, B, C...) |
| Dataset | `datasets` metadata plus versioned `dataset_files` named references |
| BOM / BOM Line | `bom_lines` (parent/child revision, quantity, find number) |
| Audit history | `audit_events` records actor, action, entity and before/after JSON |
| Workflow | `workflow_templates`, `workflow_steps`, `workflow_instances`, `workflow_tasks` and `workflow_decisions` |
| Change (Problem Report / Change Request / Change Notice) | `changes`, `change_items` and ordered `change_reviews` |
| Project schedule | `projects`, shared `tasks`, and directed `task_dependencies` with conflict state computed from dates |
| Requirement | `requirements` (self-referencing `parent_id` hierarchy) plus `requirement_baselines`/`requirement_baseline_items` and `verification_records` |
| Quality (Issue / Defect / Nonconformance) | `quality_records` with structured `quality_actions` (Containment/Corrective/Preventive) |
| FMEA | `fmea_analyses`, `fmea_entries` (S/O/D, server-computed RPN and revised RPN) and `fmea_actions` |
| Compliance | `compliance_records`; obligations and evidence are `object_links` rows, not a duplicate requirements table |
| Users / Groups / Projects / ACLs | `users.active`, `groups` + `user_groups`, `project_members` (on the existing `projects` table), and `acl_entries` |
| Relations | `requirement_links` (Requirement-sourced) and the generalized `object_links` (Quality/FMEA/Compliance-sourced) are the named relations tables — no longer just implicit foreign keys |
| MBOM | `mbom_lines` (parent/child revision, quantity, find number, sequence, optional `operation_id`, optional `source_bom_line_id` back to the originating EBOM `bom_lines` row) |
| Process plan / routing | `process_plans` (one per item revision) with sequenced `process_operations`, each optionally assigned a `work_centers` row |
| Supplier | `suppliers` (approval lifecycle) with `supplier_parts` (per-item or per-revision sourcing relationships) |
| Supplier quote | `supplier_quotes` (historical, never overwritten) with `quote_breaks` (quantity-dependent pricing) |
| Sourcing selection | `sourcing_selections` — one explicit chosen quote per item revision, distinct from an automatic "best option" |
| Manual/manufactured cost | `cost_records` (category, amount, currency, effective dating) |
| Cost snapshot | `cost_snapshots` — a frozen EBOM/MBOM roll-up (full tree + total + completeness), immune to later supplier/rate changes |

## Request and storage flow

```text
Browser SPA
   │  JSON / raw file bytes + bearer token
   ▼
Express routes ──► authentication ──► role authorization
   │                                      │
   ├──► SQLite metadata and audit events  │ reject 401/403
   │
   └──► private file vault (random names)
             │
             └── authenticated preview/download only
```

```text
Item ──1:N──► Item Revision ──1:N──► Dataset ──1:N──► Dataset File Version
                     │
                     ├──1:N──► BOM Line ──N:1──► child Item Revision
                     ├──1:N──► Workflow Instance ──1:N──► Task ──1:N──► Decision
                     └──N:M──► Change ──1:N──► Change Review
```

## API invariants

- Released BOM structures are immutable. A user must create a new working
  revision before changing the structure. The same rule applies to MBOM
  lines on a Released revision and to operations on a Released process plan.
- Costing never mutates product or manufacturing data — it only reads
  items/revisions/EBOM/MBOM/process plans and writes to its own tables
  (`cost_records`, `cost_snapshots`, `sourcing_selections`). A cost
  calculation is always server-computed from current data; a
  client-submitted total is never trusted or stored as given. Mixed
  currencies are never silently summed — the total is reported as unknown
  along with a `mixedCurrency` flag rather than combined into one number. A
  stale (expired or not-yet-valid) sourcing selection is reported as such,
  never silently substituted with a different supplier's quote.
- Lifecycle transitions are explicit and role-gated.
- Mutation endpoints record audit events.
- List/search endpoints are bounded and paginated.
- Dataset files are limited to 25 MB and an explicit engineering/document
  extension allowlist. Stored names are random and the vault is outside the
  public static directory.
- SHA-256 hashes identify duplicate content while retaining intentional dataset
  versions. Released revisions cannot accept, version, edit or delete datasets.
- Existing SHA-256 demo passwords are upgraded to salted scrypt hashes on a
  successful login.
- Starting a workflow moves an In Work revision to In Review. Rework or
  rejection returns it to In Work; final approval releases it.
- Change status follows Draft → In Review → Approved/Rejected → Implemented.
  Designers submit for review; only Managers approve, reject or implement.
  Title/description/priority edits are blocked once a change leaves Draft or
  In Review.

## Test isolation

`TCX_DATABASE_PATH` can point the server at a separate SQLite file. Integration
tests use this setting with a temporary database, exercise real HTTP and SQL
mutations, and remove the database after the test server closes. The development
database is therefore never changed by the test suite.
