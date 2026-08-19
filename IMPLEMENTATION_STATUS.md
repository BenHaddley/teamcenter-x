# Implementation status

Two agents share this repo: **Claude** (PLM domain/backend: requirements,
workflow, change management, enterprise IAM) and **GPT** (frontend-heavy:
BOM editing UI, scheduling, Gantt, task board, 3D viewer/conversion). This
file is Claude's log — GPT should keep its own entries here too so both
sides can see what changed and why.

## Completed

- **GPT Milestone 8 — Enterprise Administration + ACL UI (done).** Added an integrated Teamcenter-style Administration workspace with Users, Groups, Projects and Access Control sections. Managers can inspect accounts, fixed server roles, groups, projects and explicit ACLs; Administrators can create, edit, activate/deactivate and assign group memberships. Group/project member pickers use real users and reject duplicates. Projects reuse the scheduling project store, and the UI explicitly states that membership is organizational rather than an automatic security boundary. A reusable `openAclEditor(objectType, objectId)` renders explicit User/Group/Role grants, the five server permissions, grant/revoke controls, and current-user ACL decisions. `true`/`false` are labeled explicit decisions; `null` is labeled default route/role behavior, never a computed Teamcenter Effective ACL. Protected-object choices come from a Manager-gated API instead of requiring numeric IDs, and Dataset attachment cards provide a direct Access entry point. Dataset source/model derivative endpoints retain inherited Read ACL and guessed-URL protection. No IAM/schema replacement was introduced. Manual populated-database verification created a disposable user, group and project membership, demonstrated Dataset 16 source and derivative 1 access as 200 → 403 → 200 through ACL changes, confirmed deactivation invalidated its session (401), and confirmed state persisted after restart. 53 shared tests pass. No browser executable was available for visual click-through; JavaScript, server syntax, duplicate HTML IDs and HTTP contracts were verified. Known fidelity gaps remain: no Access Manager Rule Tree, automatic metadata-driven ACL computation, Person/User split, resource pools, Business Modeler, Revision Rules or configurable metadata types.

- **GPT Milestone 7 — Local 3D conversion pipeline (done).** Added a local,
  persistent source-file → authenticated GLB derivative workflow beneath the
  existing Product Dataset viewer. Native `.glb` is used directly; `.gltf` is
  direct only when self-contained (data URIs/no external resources). `.stl` is
  genuinely converted in-process with Three `STLLoader` 0.179.1 and
  `@gltf-transform/core` 4.2.1. STEP/STP, IGES/IGS, OBJ, 3MF, JT, PRT, ASM and
  proprietary CAD remain explicitly Unsupported until a real local adapter is
  installed. New `model_derivatives` records persist source Dataset/file and
  SHA-256, target, status, converter/version, pipeline version, deterministic
  cache key, separate stored output, checksum/size, timestamps and bounded
  failure text. Cache identity is source-file ID + source SHA + target +
  converter/version + pipeline version, preventing stale or cross-ACL reuse.
  Generated files live under the private vault `derivatives/` area; source
  bytes are read-only and checksum-verified. Conversion uses no shell, child
  process, cloud service or user-derived output path; sizes are bounded,
  filenames are ignored for storage paths, outputs are atomically stored and
  validated for GLB magic/version/length before Ready. Dataset Read ACL is
  inherited for status and every derivative download, including guessed URLs.
  APIs: `GET/POST /api/dataset-files/:fileId/viewable` and authenticated `GET
  /api/model-derivatives/:id/download`. Failed conversions persist and POST
  retries the same cache record; fresh Converting records suppress duplicate
  work and stale records can recover. Request/complete/fail audit events are
  written. The existing Dataset `View 3D` action now resolves native, cached,
  convertible and unsupported states transparently through the same Three.js
  viewer. Fresh test databases and the populated database migrated without
  reset. Manual verification used `000746/B`: Dataset 15/File 2 remained
  native; Dataset 16/File 3 STL produced derivative 1 (valid 856-byte GLB),
  reused it before and after restart, and the same Three GLTFLoader parsed one
  mesh/triangle. 42 shared tests pass. Known limitation: only STL conversion
  is implemented; external-resource glTF and native/proprietary CAD conversion
  are intentionally unsupported. Future converters extend
  `server/model-conversion.js` without changing Dataset routes or the viewer.

- (pre-existing baseline) Auth/sessions, items/revisions/BOM, lifecycle
  rules, dataset file vault, workflow engine (templates/instances/inbox/
  decisions), change management (impact traversal, Engineer→Manager
  review routing). 12 tests passing before this log started.
- GPT Milestone 1: Product-structure rows can be selected and edited in a
  modal with quantity/find-number validation. Saves use the existing BOM
  PATCH endpoint, update the table without reloading the application, and
  show lifecycle or permission errors without discarding the form. BOM API
  coverage now verifies both fields and invalid quantities.
- **Claude Milestone 1 — Requirements management (done).** New tables:
  `requirements` (req_id/title/description/type/status/priority/revision/
  parent_id self-reference/owner), `requirement_links` (polymorphic
  target_type ∈ Requirement|Item|Dataset|Change, with `relation` and a
  UNIQUE constraint blocking duplicate links), `requirement_baselines` +
  `requirement_baseline_items` (frozen field snapshots, immune to later
  edits), `verification_records` (method/status/evidence dataset/verifier).
  New router `server/routes/requirements.js` mounted at
  `/api/requirements`: CRUD + archive, link/unlink, incoming-link query,
  verification CRUD, coverage rollup, baseline create/get/compare
  (added/removed/modified/unchanged). Circular parent assignment is
  rejected (walks the ancestor chain). Baseline creation is Manager-gated;
  everything else is Designer-gated, reads are any authenticated user.
  Frontend: the Requirements screen (`public/index.html` /
  `public/app.js` / `public/requirements.css`) is fully wired — list,
  detail/edit panel, link dialog (item/requirement/change/dataset),
  verification dialog with inline status changes, and a baseline dialog
  with create + compare views. Seed data reuses the original mockup's
  REQ-1024..1036 as a real parent/child tree under REQ-1020, with one
  Satisfies link and two verification records (one Passed, one In
  Progress). 5 new tests added (hierarchy + cycle rejection, item linking
  + duplicate/404 handling, incoming links, verification + coverage,
  baseline freeze + compare).
- **Claude Milestone 2 — Workflow completion (done).** New tables:
  `workflow_task_events` (unified delegation/escalation log: task, event
  type, from/to/actor user, note, timestamp) and
  `workflow_step_transitions` (template_id/from_step/on_decision/to_step —
  structured, deterministic branch table; no code-execution rules engine).
  `workflow_tasks` gained a `due_date` column (migrated in for existing
  rows). New endpoints on `server/routes/workflows.js`: `POST
  /tasks/:taskId/delegate` (assignee or Manager only, target must hold at
  least the step's required role), `POST /tasks/:taskId/escalate`
  (Manager-only), `PATCH /tasks/:taskId/due-date`, `GET
  /tasks/:taskId/events`. `POST /instances` now accepts an optional
  `dueDate` for the first task. Every task response (inbox, instance
  detail, task mutations) now carries a computed `due_status`:
  `Overdue`/`Due Today`/`Upcoming`/`Completed Late`/`null`.
  Branching: the decision handler checks `workflow_step_transitions`
  first — a matching row with a `to_step` reactivates that step (even out
  of sequential order, e.g. looping back); a matching row with `to_step
  = NULL` ends the instance using the existing approve/reject/rework
  terminal logic; **no matching row at all falls back to the original
  linear "next Pending step" behavior**, so templates without explicit
  transitions are unaffected — this is what keeps the change backward
  compatible. The seeded "Engineering Release" template now has a 5th
  step ("Rework Notice", assigned to the original submitter) and full
  transition coverage demonstrating two divergent paths: reject at
  Engineering/Quality/Release ends the instance immediately as Rejected
  (skipping remaining steps), while rework at those steps loops through
  Rework Notice and back to Engineering for re-review. Frontend: the
  existing Inbox task-detail view (built earlier, not by this milestone)
  now shows a due-date badge and Delegate/Escalate/Set-due-date actions
  (simple `prompt()`-based, matching the existing decision-comment
  pattern already used for change reviews). 8 new tests added (template
  step count bumped 4→5, delegation + event history, escalation
  Manager-gate + event history, due-date classification + invalid-date
  rejection, and a full two-path branching test: one instance rejected
  mid-flow, one instance reworked through the loop and completed).
- **GPT Milestone 2 — Persistent scheduling and tasks (done).** Extended the
  existing dashboard `tasks` table instead of creating a second task store;
  added task codes, project/assignee references, start/end calendar dates,
  progress, milestone, priority, timestamps and soft archival. Added the
  minimal `projects` table and seeded Electric Drive Release project. New
  `server/routes/schedules.js` provides project creation plus task list/get/
  create/partial-update/archive, filters and server-side validation. The
  Schedule screen now has persistent task rows, metrics, filters and a shared
  create/edit/archive dialog with loading, empty, overdue and error states.
  Restart-level manual verification passed. One scheduling integration test
  covers CRUD, persistence, association, status/progress, assignee, filters,
  invalid dates/ranges and archive behavior; all 23 shared tests pass.
- **GPT Milestone 3 — Task dependencies and cycle prevention (done).** Added
  `task_dependencies` as a directed predecessor→successor graph with explicit
  `Finish-to-Start` type, creator and timestamp. Schedule APIs now create,
  list and remove dependencies; task detail returns predecessor/successor
  collections and task lists return a flat graph contract for Gantt. Server
  validation rejects self/duplicate/missing/archived/cross-project links,
  unsupported types and cycles using iterative graph traversal. Conflict state
  is computed when a successor starts before its predecessor ends; dates are
  never rewritten. Archiving preserves historical edges, marks them inactive
  in task detail and excludes them from active list graphs. The task editor
  provides a same-project predecessor selector, predecessor removal, successor
  inspection and visible conflict/archive states. Dependency add/remove writes
  existing audit events. Fresh-database plus real restart verification passed.
  One comprehensive graph test was added; all 27 shared tests pass.
- **GPT Milestone 4 — Editable Gantt view (done).** Added a dependency-free
  HTML/CSS/SVG timeline inside the existing Schedule area; no frontend package
  or Gantt-only storage was introduced. List and Gantt share the same filtered
  `/api/schedules/tasks` feed and task editor. The Gantt renders duration bars,
  progress, distinct milestone diamonds, unscheduled states, today, day/week/
  month scales, horizontal navigation, Finish-to-Start arrows and visible
  conflict styling. Bars can be dragged to move dates and resized from either
  edge; milestones can be dragged. Every interaction persists through the
  existing task PATCH endpoint, then reloads authoritative tasks/dependencies;
  rejected edits reload and restore persisted positions. Task labels/bars open
  the shared editor and include keyboard/ARIA labels. One integration test was
  added for the exact Gantt feed contract, filtered data, milestone state,
  move/resize persistence, conflict recalculation, invalid-update rollback and
  archive exclusion. Isolated fresh-database and real server-restart manual
  verification passed; all 28 shared tests pass.
- **GPT Milestone 5 — Task Board (done).** Added Board as the third Schedule
  projection beside List and Gantt. It uses the same filtered task/dependency
  feed, shared task editor and five server-valid statuses; there is no Board
  schema, task copy or local persistence. Cards show project, assignee,
  priority, progress, milestone, end date, overdue text and dependency-conflict
  warnings, ordered deterministically by priority/due date/title/task ID.
  Native drag/drop and a keyboard-accessible status selector PATCH only the
  task status, then reload authoritative state; failure/403/stale-task errors
  reload the persisted column rather than retaining a DOM-only move. Same-
  column drops are explicit no-ops because no persistent ranking field exists.
  Status-filtered feeds now retain active dependency edges touching a visible
  task so conflict warnings remain available even when the other endpoint is
  filtered out. Normal task audit events and role enforcement are reused. One
  integration test covers status persistence, filtered Board data, conflict
  visibility, preservation of project/dates/assignee/progress/milestone and
  dependencies, invalid-status rollback, Viewer denial, Completed→100% and
  archive exclusion. Isolated restart-level verification passed; all 35 shared
  tests pass.
- **Claude Milestone 3 — Change management completion (done).** Extended
  `changes` with `closed_by`/`closed_at`, and `change_items` with
  `implementation_status` (`Not Started`/`Done`), `new_revision_id` and
  `implemented_at` — no new tables, reused the existing relation rows.
  New endpoints on `server/routes/changes.js`: `POST
  /:changeId/items/:relationId/implement` (Designer+; requires the change
  be Approved or already Implementing — auto-transitions Approved→
  Implementing on the first call). For an **Affected** relation it creates
  a real next revision of that item (same `nextRevision`/BOM-copy logic as
  `items.js`'s own revise endpoint, so Items/BOM/audit stay the single
  source of truth) and optionally applies field `updates` (material, cost,
  hardness, makeOrBuy, partCategory, className) onto the new revision; for
  a **Solution** relation it just marks the relation Done (no new part is
  auto-created — out of scope, matches "don't invent unnecessary
  complexity"). `GET /:changeId/compare` returns a structured before/after
  diff (`changedFields` + full before/after snapshots for revision/status/
  material/cost/hardness/make_or_buy) for every relation that has been
  implemented — no unstructured text diffing. `POST /:changeId/close`
  (Manager-only) requires status `Implementing` AND every linked relation
  (Affected and Solution) at `implementation_status='Done'`; otherwise 409
  with the specific pending items listed. Frontend: the Changes screen now
  shows a per-item implementation badge + "Implement" button (prompts for
  an optional material update), an implementation-comparison panel once
  any item has a new revision, and a "Close change" button once
  Implementing. 1 new test covering the full lifecycle: blocked-before-
  Approved, submit → Engineer/Manager review → Approved, blocked-close-
  before-Implementing, implement (Affected → real new revision + field
  change), compare shows the diff, blocked-close-with-pending-Solution-
  item, implement the Solution item, close succeeds, and the item's
  revision history on `/api/items/:itemId` shows the new revision.
- **Claude Milestone 4 — Enterprise identity and access control (done).**
  All four core Claude milestones are now complete. New tables: `groups`
  + `user_groups` (many-to-many; existing `users.group_name` text was
  migrated into real group rows + memberships, so no data was lost —
  `group_name` itself is left in place for backward compatibility, not
  removed), `project_members` (project_id/user_id/role, reusing GPT's
  existing `projects` table rather than creating a second one), and a
  generic `acl_entries` table (object_type/object_id/principal_type ∈
  User|Group|Role/principal_id/permission ∈ Read|Create|Modify|Delete|
  Administer). `users` gained an `active` column (default 1). New shared
  module `server/acl.js` exports `hasObjectAccess(user, objectType,
  objectId, permission)` — returns `true`/`false` when ACL entries exist
  for that object (explicit decision, Administrators always pass), or
  `null` when none are configured (caller falls back to its normal role
  gate) — this is the "centralised authorisation mechanism" the milestone
  asked for; also removed a duplicate local `roleRank` from
  `workflows.js` in favor of importing the one already exported from
  `auth.js`, so there is now exactly one role-rank table in the codebase.
  New router `server/routes/admin.js` mounted at `/api/admin`: user
  list/create/patch (role, displayName, active, group membership) —
  Administrator-only for mutations, with a guard rail rejecting demotion/
  deactivation of the last active Administrator; group list/create/
  membership add/remove; project-member list (open) /add/remove
  (Manager+, reusing GPT's `projects`); ACL grant/list/revoke
  (Manager+ — deliberately *not* additionally gated through
  `hasObjectAccess` itself, since that would let a Manager who had just
  created an object's first ACL entry immediately lock themselves out of
  managing it further — a real bug caught while writing the tests, fixed
  before landing). **Deactivation is enforced immediately, not just on
  next login**: `PATCH /admin/users/:id {active:false}` deletes that
  user's sessions server-side in the same request, and both `requireAuth`
  and `GET /api/auth/me` independently re-check `active` as defense in
  depth. ACL enforcement is wired into two real endpoints as a concrete,
  tested demonstration that this is genuine server-side authorization —
  `PATCH /api/requirements/:reqId` and `PATCH /api/changes/:changeId` —
  each checks `hasObjectAccess(..., 'Modify')` after its existing role
  gate; a matching test proves a Designer who normally passes the role
  gate gets a real 403 once an ACL entry restricts Modify to a different
  role, and access returns to normal once the entry is revoked. No UI
  was built for this milestone — GPT's own execution order already lists
  "Integrate enterprise permissions into UI" as item 8, so building an
  admin screen here would duplicate that work; the API is fully usable
  and tested standalone via `/api/admin/*`. 3 new tests (user/group CRUD
  + deactivation revokes access immediately + last-Administrator guard;
  project membership role-gating; ACL grant/deny/revoke round-trip
  proving real server-side enforcement beyond the role gate).

- **Claude Milestone 5 — Quality, FMEA and compliance (done).** New shared
  module `server/links.js`: generalizes `requirement_links` into
  `object_links` (source_type/source_id/target_type/target_id/relation),
  reused by all three domains below instead of building three near-identical
  link tables. New tables: `quality_records`
  (quality_id/type/title/severity/priority/status/root_cause/project/owner/
  closed_by/closed_at) + `quality_actions`
  (Containment/Corrective/Preventive, owner, due_date, status); `fmea_analyses`
  + `fmea_entries` (severity/occurrence/detection/rpn +
  revised_severity/occurrence/detection/rpn) + `fmea_actions`;
  `compliance_records` (authority/revision/applicability/status). New routers
  `server/routes/quality.js`, `fmea.js`, `compliance.js` mounted at
  `/api/quality`, `/api/fmea`, `/api/compliance`.
  **Quality lifecycle**: Open → Investigation → Containment → Corrective
  Action → Verification → Closed, enforced by a `permitted` transition table
  matching the `changes.js`/`workflows.js` convention. Closure requires (1) a
  recorded root cause, (2) every `quality_action` at status `Done`, and (3)
  any `object_links` row with `relation='ResolvedBy'` pointing at a Change
  whose status has progressed past Draft/Open/In Review/Rejected — this is
  the Quality↔Change integration point, reusing the completed
  change-implementation system rather than duplicating it.
  **FMEA**: Severity/Occurrence/Detection are validated as integers 1–10 on
  every write (create and patch); out-of-range or non-integer values (0, 800,
  -4, etc.) return 400 before touching the database. RPN = S×O×D is always
  computed server-side — a client-submitted `rpn` is silently ignored, never
  trusted. Revised S/O/D (post-mitigation) produce a `revised_rpn` the same
  way. `GET /fmea/entries/high-risk?threshold=N` filters on
  `COALESCE(revised_rpn, rpn)`, so a mitigated entry's *current* risk is what
  gets filtered on, not its original pre-mitigation RPN — verified live: an
  entry seeded at RPN 378 (S9×O6×D7) with a mitigation bringing it to
  revised RPN 90 (S9×O2×D5) no longer appears at `threshold=100` but does at
  `threshold=80`, alongside an unmitigated entry at RPN 84.
  **Compliance**: obligations are `object_links` rows (Compliance→Requirement,
  relation `Obligation`) — deliberately *not* a second requirements table, per
  the instruction to reuse Requirements rather than duplicate it. Coverage is
  computed by reading each mapped requirement's own `verification_records`
  and `requirement_links`/evidence_dataset_id — evidence and verification
  status live on the Requirement, the single source of truth, not duplicated
  onto Compliance. `total`/`mapped` counts distinct requirement IDs (the
  `object_links` UNIQUE constraint plus a 409 on duplicate mapping prevents
  double-counting — this was called out explicitly given the earlier
  verification-coverage bug, and was tested: mapping the same requirement
  twice returns 409, not a second obligation). `missingEvidence` counts
  obligations with no `evidence_dataset_id` on any verification and no
  `Dataset`-targeted `requirement_links`. Compliance-level `Evidence`
  `object_links` (Verification/Dataset/Item/Change) exist separately for
  general, not-per-requirement evidence (e.g. an overall test report).
  **Authorization**: `PATCH` on all three domains calls
  `hasObjectAccess(user, 'Quality'|'FMEA'|'Compliance', id, 'Modify')` after
  the existing role gate, exactly matching the Requirements/Changes pattern
  from Milestone 4 — no new hard-coded role logic. Live-verified: a Manager
  grants an ACL restricting Quality Modify to the Manager role; the normal
  Designer owner (who passes the role gate) then gets a real 403.
  **Audit**: CREATE/UPDATE/STATUS/LINK/UNLINK/ADD_ACTION/UPDATE_ACTION on
  Quality; CREATE/UPDATE/ADD_ENTRY/UPDATE_ENTRY/REVISE_RATING/REMOVE_ENTRY/
  ADD_ACTION/UPDATE_ACTION/LINK/UNLINK on FMEA; CREATE/UPDATE/
  MAP_REQUIREMENT/UNMAP_REQUIREMENT/ADD_EVIDENCE/REMOVE_EVIDENCE on
  Compliance — all through the existing `audit()` helper, storing identifiers
  and transition data, not full payloads.
  **Frontend**: three new nav items/screens (Quality, FMEA, Compliance) in
  `public/index.html`/`app.js`/`quality.css`, following the established
  list+detail pattern from Requirements/Changes. FMEA entries render as a
  table with S/O/D/RPN columns; rows at RPN ≥ 100 get a `high-risk` CSS class
  (red RPN cell); revised RPN renders in green. Compliance shows a coverage
  bar + 4-stat grid + obligations list. Primary create actions (new quality
  record/FMEA/compliance record, new FMEA entry) use dialogs; secondary
  actions (add link, add action, revise ratings, map requirement, add
  evidence) use `prompt()`, matching the precedent set by delegate/escalate
  in Milestone 2 — this keeps the dialog-markup surface proportional to how
  often each action is used.
  **Seed data** demonstrates the full integration scenario end-to-end:
  REQ-1028 (Ingress protection) gets a `Failed` verification →
  QR-00001 (enclosure seal nonconformance) links to REQ-1028 (Affects),
  item 000746 (Affects), and CR-00428 (ResolvedBy), with a Done containment
  action and an initially-Open corrective action → FMEA-00001 analyzes
  item 000746 with 3 failure modes, one mitigated from RPN 378 to 90 →
  COMP-00001 (IP65 Ingress Protection, IEC 60529) maps REQ-1028 and REQ-1024
  as obligations. **Manually verified live** (not just seeded, actually
  driven through the real API): completed the open corrective action →
  closure still blocked on the linked change's status → submitted CR-00428
  through the real Engineer→Manager review to Approved → quality closure
  then succeeded, `closed_at` set. (This also surfaced and fixed unrelated
  leftover dev-DB corruption: CR-00428 had status `'In Review'` with zero
  `change_reviews` rows, a relic of a PATCH-status endpoint from early in
  this session that no longer exists in the current `changes.js` — reset to
  `Open` and pushed through the real `/submit` flow instead of just noting
  it.) 6 new tests: quality lifecycle + both closure gates (action-pending,
  change-pending) + successful closure after both resolve; quality ACL
  denial/grant; FMEA rating validation + server-side RPN + revised RPN;
  FMEA PLM links + high-risk filtering using revised RPN; compliance
  mapping + duplicate-mapping 409 + evidence + coverage math including the
  failed-verification and missing-evidence cases; and a cross-domain
  traceability test (Requirement→Verification→Quality→Change chain is
  queryable end-to-end).

All five Claude milestones completed so far are verified against both a
fresh database and the existing populated dev database (GPT's scheduling,
dependency, and Gantt data all coexist without collision — every new table
in this milestone is additive, no existing table or column was altered).
Quality/FMEA/Compliance was explicitly scoped to stop before MBOM per this
milestone's instructions — MBOM, product costing/suppliers, service
lifecycle, systems-engineering backend, and production hardening remain
untouched.

- **Claude Milestone 6 — Manufacturing BOM (MBOM) foundation (done).** New
  tables: `mbom_lines` (parent/child revision, quantity, find number,
  sequence, optional `operation_id`, optional `source_bom_line_id` pointing
  back at the originating EBOM `bom_lines` row for traceability — `NULL`
  means a manufacturing-only addition with no design-BOM equivalent, e.g. a
  consumable), `process_plans` (one per item revision, auto-numbered
  `PP-00001`, Draft/Released/Obsolete), `process_operations` (sequenced,
  UNIQUE per plan+sequence, optional `work_center_id`, standard time), and
  `work_centers` (shared manufacturing master data). New router
  `server/routes/mbom.js` mounted at `/api` (like `datasets.js`, so it can
  define its own nested `/items/:itemId/revisions/:revision/mbom...` paths
  alongside top-level `/process-plans` and `/work-centers`).
  **MBOM vs EBOM**: MBOM is a genuinely separate structure from
  `bom_lines`, not a view over it — this mirrors real Teamcenter, where the
  manufacturing structure can restructure, add consumables, or omit
  engineering-only parts. `POST .../mbom/seed-from-ebom` bulk-copies the
  revision's current EBOM into MBOM lines (tagging `source_bom_line_id`)
  and is idempotent — a second call skips EBOM lines already seeded rather
  than duplicating them. `GET .../mbom/compare` reports `ebomOnly` (design
  parts missing from the manufacturing structure), `mbomOnly`
  (manufacturing-only additions), and `matched` lines, using
  `source_bom_line_id` as the join key rather than fuzzy-matching by item.
  **Process plans**: sequenced operations with a work center and standard
  time; an MBOM line can optionally reference the operation that consumes
  it (validated to belong to a process plan for the *same* revision — an
  operation from another item's plan is rejected with 400). Released item
  revisions block MBOM line mutations and released process plans block
  operation mutations, mirroring the existing EBOM Released-immutability
  invariant exactly (same 409 pattern as `items.js`'s BOM endpoints).
  **Work centers** are Manager-gated to create (shared cross-cutting master
  data, same rationale as why baseline creation is Manager-gated in
  Requirements), but any authenticated user can read them.
  **Authorization**: `PATCH /api/process-plans/:planId` calls
  `hasObjectAccess(user, 'ProcessPlan', id, 'Modify')` after the Designer
  role gate — same pattern as Requirements/Changes/Quality/FMEA/Compliance,
  no new hard-coded role logic. MBOM lines themselves follow the same
  role-gate-only pattern as EBOM `bom_lines` (no per-line ACL, matching
  precedent).
  **Audit**: ADD/UPDATE/REMOVE/SEED_FROM_EBOM on MBOMLine; CREATE/UPDATE/
  ADD_OPERATION/UPDATE_OPERATION/REMOVE_OPERATION on ProcessPlan; CREATE/
  UPDATE on WorkCenter — through the existing `audit()` helper.
  **Frontend**: a new Manufacturing nav item/screen
  (`public/index.html`/`app.js`) follows the established list+detail
  pattern (reusing `.requirements-panel`/`.req-section`/`.fmea-table`
  styling from `requirements.css`/`quality.css` — no new stylesheet
  needed). Process plan detail shows operations and MBOM lines together
  (a plan is 1:1 with an item revision), with Seed-from-EBOM and
  Compare-to-EBOM buttons and dialogs for the two primary create actions
  (new plan, new operation, new MBOM line); per-row edit/remove use
  `prompt()`/`confirm()`, matching the established "dialog surface
  proportional to how often each action is used" precedent from Milestone
  5. A separate Work centers dialog lists/adds work centers inline.
  **Seed data**: extended the Gearmotor Main Assembly (000746) with
  `PP-00001` (3 operations: sub-assemble drivetrain, seat enclosure gasket,
  final seal/function test) and MBOM lines — the gearmotor's current EBOM
  lines copied in at operation 1, plus a genuinely new `CONS-00001`
  "Enclosure Gasket" item as a manufacturing-only consumable at operation 2
  (deliberately a new item, not a relabeled existing one, so the
  compare/`mbomOnly` demo isn't misleading). 2 new tests: MBOM seed-from-
  EBOM + idempotency + compare (ebomOnly/mbomOnly/matched) + manufacturing-
  only add/edit/remove + Released-revision immutability for both line-add
  and seed-from-EBOM; process plans + operations + sequence-uniqueness 409
  + cross-revision operationId rejection + work-center Manager gate +
  duplicate-code 409 + ProcessPlan ACL denial/grant (mirroring the
  Requirements/Quality ACL tests) + Released-plan operation-mutation 409.
  All 38 shared tests pass (35 before this milestone + 1 GPT dataset-ACL
  test landed concurrently + these 2). Live-verified via curl against the
  running dev server end-to-end (seed-from-ebom, compare, work-center
  Manager gate, operation sequence conflict) before writing the automated
  tests, per established practice.

- **Claude Milestone 7 — Product costing and suppliers (done).** New tables:
  `suppliers` (auto-numbered `SUP-00001`, validated Prospective/Approved/On
  Hold/Inactive lifecycle — creating or PATCHing a supplier to `Approved`
  requires a Manager even when a Designer created it, the concrete
  distinction between "we have a quote" and "this supplier is approved for
  use" the milestone asked for); `supplier_parts` (supplier↔Item, optional
  specific `item_revision_id`, supplier/manufacturer part numbers, approved/
  preferred flags, lead time, min order quantity, effective dating —
  duplicate identical relationships rejected 409, and a part can have any
  number of suppliers); `supplier_quotes` (auto-numbered `Q-00001`, currency,
  status, validity dates — a new price is always a *new* quote row, nothing
  is ever overwritten) + `quote_breaks` (quantity-dependent pricing,
  `UNIQUE(quote_id, min_quantity)`); `sourcing_selections` (one explicit
  chosen quote per item revision, `UNIQUE(item_revision_id)`, upserted via
  `ON CONFLICT`); `cost_records` (manual/manufactured cost inputs — category
  enum, amount, currency, effective dating); `cost_snapshots` (frozen
  method/quantity/asOf/total/currency/completeness/full breakdown tree,
  mirroring the immutable-baseline pattern already used for Requirements).
  `work_centers` gained `labor_rate_per_hour`/`machine_rate_per_hour`/
  `overhead_rate_per_hour`/`currency`; `process_operations` gained
  `setup_minutes`/`run_minutes_per_unit` — both via `ALTER TABLE`, both
  validated non-negative, both wired into the existing Milestone 6
  create/edit endpoints in `server/routes/mbom.js` rather than duplicated.
  **Costing engine**: new `server/costing.js` is the single place that
  computes cost — no route file does its own arithmetic, and a
  client-submitted total/cost is always ignored, never trusted (tested:
  posting a snapshot with a fake `total:999999` in the body silently gets
  overwritten by the server-computed value). `selectBreak` picks the highest
  `min_quantity` at or below the requested quantity (boundary-tested at
  9/10/99/100 against 1/10/100 break rows). `purchasedPartCost` prefers an
  explicit `sourcing_selections` row when present and its quote is
  currently valid; a stale (expired *or not-yet-valid*, date-range checked
  against server UTC "today") selected quote is reported as stale and never
  silently swapped for a different supplier. With no selection, it
  auto-resolves only when exactly one valid Approved quote exists —
  otherwise it reports the sourcing as ambiguous with the full options list,
  never picks lowest-price by default. `leafCost` branches on the Make/Buy
  intent already on `item_revisions.make_or_buy`; unspecified falls back to
  best-available purchased-then-manufactured cost with an explicit warning
  rather than silently guessing. `processPlanCost`/`operationCost` compute
  setup+run time × the assigned work center's labor/machine/overhead rates;
  a work center with all-zero rates is treated as "not configured" (missing,
  not a real zero) and an operation with time but no assigned work center is
  likewise missing — both propagate up as `Incomplete`, not as a silently
  short total (fixed a real bug here during testing: summing only the known
  operations and calling that the total made a partially-missing process
  cost look complete — now any missing operation makes the whole
  `processPlanCost` result unknown). `ebomRollup`/`mbomRollup` build a full
  line-level tree (not just a number), recursing with an ancestor-`Set` cycle
  guard (the schema doesn't prevent deep multi-level cycles, only direct
  self-reference); MBOM falls back to EBOM structure per-level when no MBOM
  is defined there yet, and always adds that level's own `processPlanCost`
  as an `Operations` child — this is *why* MBOM and EBOM totals can
  legitimately differ, along with manufacturing-only lines
  (`source_bom_line_id IS NULL`). `summarizeTree` walks the tree once for
  `total`/`currency`/`completeness`/`mixedCurrency`/`missingLines`: `total`
  is `null` when *nothing* in the tree has a known cost (not `0` — a real
  fix made during testing, since `0` and "totally unknown" were previously
  indistinguishable), is the sum of whatever *is* known when only some
  lines are missing (a partial total, not null and not zero), and is `null`
  with `mixedCurrency:true` when known costs span more than one currency —
  no implicit conversion exists or was attempted. Quantity multiplies
  correctly through nesting (tested: assembly qty 2 × BOM line qty 1 × $45
  = $90). `compareEbomMbom` reports both totals, the MBOM-only
  manufacturing/process cost components, and a difference/percentage only
  when both totals are known and share a currency (`comparable:false` +
  explanatory `note` otherwise, e.g. "one or both totals are incomplete").
  **Change/Quality integration**: `GET /api/changes/:changeId/cost-impact`
  computes before/after cost per Affected/Solution relation using the
  existing `change_items.new_revision_id` — a relation not yet implemented
  reports "not yet implemented" rather than a fabricated delta; an
  implemented relation whose new revision has no cost data of its own
  reports the after-cost as unknown rather than copying the before-cost
  (this doesn't duplicate Change Management, it just reads its existing
  state). `server/links.js` gained `Supplier`/`SupplierPart` target-type
  support and `quality.js`'s link endpoint accepts them, so a Quality record
  can link to a Supplier through the same `object_links` model as
  everything else — no parallel supplier-quality system was built.
  **Authorization**: `PATCH /api/suppliers/:id` calls `hasObjectAccess(user,
  'Supplier', id, 'Modify')` after the Designer role gate, identical to
  every other domain; work-center create/edit stays Manager-gated exactly
  like Milestone 6. Costing itself performs no product-data mutation at
  all — verified live and by test that a full EBOM/MBOM cost calculation
  and a snapshot creation leave `bom_lines`/`mbom_lines`/`item_revisions`
  byte-for-byte unchanged, and that costing reads work against a Released
  revision without needing to unlock it (only *structural* MBOM/operation
  mutations require In Work, matching the existing EBOM rule).
  **Audit**: CREATE/UPDATE on Supplier; ADD_PART/UPDATE_PART/REMOVE_PART on
  Supplier; CREATE/UPDATE_STATUS on Quote; SELECT_SOURCING/CLEAR_SOURCING on
  ItemRevision; CREATE/DELETE on CostRecord; CREATE on CostSnapshot — all
  through the existing `audit()` helper.
  **Frontend**: a new Suppliers screen (`public/index.html`/`app.js`,
  reusing `.requirements-panel`/`.req-section`/`.fmea-table` styling —
  list+detail, supplier edit/approve, add-supplied-part dialog, add-quote
  dialog with three fixed quantity-break rows) and a Cost panel added inside
  each Manufacturing process-plan detail (EBOM cost / MBOM cost / Compare /
  Save snapshot / Snapshots buttons rendering a recursive breakdown tree +
  completeness badge + warnings list via new `.cost-*` rules appended to
  `quality.css`). Quantity/as-of-date are `prompt()`-based secondary
  inputs, matching the established dialog-vs-prompt precedent.
  **Seed data**: SealTech Ltd (Approved, preferred) and Global Seals Inc
  (Approved) both quote the `CONS-00001` enclosure gasket at different
  currencies/breaks/lead times, with SealTech's USD quote selected as
  sourcing; AltAlloys Metals (Prospective, unapproved) quotes the
  `000971` Torque Arm part for reference alongside a real `Manufactured
  Material` cost record; `WC-ASM-01`/`WC-SEAL-01`/`WC-QC-01` (from
  Milestone 6) gained real USD rates and their three seeded operations
  gained real setup/run minutes, so `000746`'s MBOM cost is a genuinely
  complete, non-trivial USD total end to end. 10 new tests covering
  supplier CRUD/approval-gating, multi-supplier/duplicate-relationship
  rejection, currency/price/break-boundary validation and quote-history
  preservation, nested EBOM roll-up with quantity multiplication, MBOM
  roll-up with manufacturing-only + operation cost + missing-then-restored
  sourcing, `requireApproved` rejection + stale-selection detection,
  missing-work-center-rate + mixed-currency reporting, snapshot
  immutability + comparison, change cost-impact + Quality→Supplier linking,
  and Supplier ACL denial/grant/revoke. All 52 shared tests pass (42 before
  this milestone, all still green + these 10 — no existing test was
  weakened). Live-verified via curl against both a fresh test DB and the
  populated dev DB before and after writing the automated tests: quantity-
  break boundaries, sourcing selection/reselection, a genuine timezone-driven
  stale-quote case (server "today" is UTC-anchored — a quote valid "from
  today" in NZT was correctly treated as not-yet-valid since UTC was still
  the prior day), snapshot-before/quote-change/snapshot-after/compare, ACL
  403, and dev-DB migration (existing MBOM/Quality/FMEA/Compliance/
  Requirements data all read back unchanged after restart).
  **Known limitations**: no line balancing or routing-level time-standard
  library; currency conversion is deliberately unimplemented (mixed
  currency is reported, never converted); quote/dataset attachment support
  is schema-only (`supplier_quotes.dataset_id`) — no dedicated upload UI was
  built for it, reusing the existing Dataset upload flow was judged
  sufficient since the field just references an existing Dataset ID.
  Frontend was verified by syntax-checking `app.js`, matching every new DOM
  id/selector, confirming reused CSS classes exist, and exercising the exact
  API calls the UI makes — not by clicking through in a real browser, since
  browser automation remains unavailable in this environment (same caveat
  as Milestone 6, still open).
  **Service Lifecycle readiness**: the core PLM backbone (Items/EBOM/MBOM/
  Process Plans/Work Centers/Changes/Quality/Requirements/IAM/Costing) is
  now a complete, internally-consistent vertical slice with real
  server-side enforcement throughout. Service Lifecycle can build on this
  foundation without further prerequisite work from this milestone.

## Currently working

- Claude: none — Milestone 7 (Product costing and suppliers) complete. Not
  started: Service Lifecycle (explicitly deferred per this milestone's
  instructions).
- GPT: see GPT's own Milestone 7 entry above (local 3D conversion pipeline,
  done) and its own log for what's next.

## Blocked

- None.

## Remaining (Claude)

Service lifecycle, systems-engineering backend, production/backend
hardening, and later Teamcenter-platform-fidelity work (configurable status
types/revision rules/object types/LOVs/access rules — see the admin-PDF
comparison earlier in this log). Product costing and suppliers is done;
line balancing, routing-level time-standard libraries, and currency
conversion remain future work within that same domain, deliberately not
attempted here.

## Remaining (GPT)

1. GLB/glTF viewer
2. Model conversion pipeline
3. Later frontend integrations listed in the two-agent roadmap

## API / schema changes other agent needs to know about

- GPT BOM UI adds no schema or API changes. It consumes the existing
  `PATCH /api/items/:itemId/revisions/:revision/bom/:lineId` response shape
  (`line.quantity`, `line.find_number`).
- GPT scheduling adds `projects` and extends the existing `tasks` table. Claude
  should extend `projects` for later enterprise ownership/ACL work, not create a
  competing table. Routes are under `/api/schedules/projects` and
  `/api/schedules/tasks`; dependency/Gantt/board work must reuse these task IDs.
- GPT dependencies add `task_dependencies`. `GET /api/schedules/tasks` now
  includes a backwards-compatible top-level `dependencies` array; task detail
  includes `{dependencies:{predecessors,successors}}`. Manage edges at
  `/api/schedules/tasks/:taskId/dependencies`. Future Gantt should consume the
  flat task list plus flat dependency array and its computed `conflict` flag.
- GPT Gantt adds no API or schema changes. `public/app.js` and `public/gantt.css`
  consume the existing flat task/dependency feed and persist all date edits via
  `PATCH /api/schedules/tasks/:taskId`. The future Task Board must likewise use
  these same task records and must not introduce board-specific task state.
- GPT Board adds no schema or mutation endpoint. `public/board.css` and the
  Schedule renderer consume the existing task feed and PATCH only `status`.
  Filtered task-list responses now include active dependency edges when either
  endpoint is visible, preserving conflict metadata for filtered views.
- New for GPT / later systems-engineering UI: `/api/requirements` (list,
  create, get/patch/archive by `req_id` or numeric id), `/api/requirements/
  coverage`, `/api/requirements/:reqId/links` (POST body:
  `{targetType:'Item'|'Requirement'|'Change'|'Dataset', relation, ...
  itemId+revision | targetReqId | changeId | datasetId}`) and `DELETE
  .../links/:linkId`, `/api/requirements/:reqId/verifications` (POST) and
  `PATCH /api/requirements/verifications/:verificationId`,
  `/api/requirements/baselines/all` (list), `POST .../baselines`
  (Manager-only), `GET .../baselines/:baselineId`, `GET
  .../baselines/:baselineId/compare`. Response envelopes: `{requirement}`,
  `{requirements,total}`, `{coverage,unverified,failedRequirements}`,
  `{links}`, `{verifications}`, `{baseline}`, `{baseline,comparison}`. No
  existing table or endpoint was changed — this is purely additive.
- New for GPT / later workflow UI: see the Milestone 2 entry above for the
  full endpoint list. Response envelopes: `{task}` (delegate/escalate/
  due-date), `{events}`. Every task object now includes `due_status`
  (nullable string) — safe to ignore if unused. Nothing existing changed
  shape; `workflow_tasks` rows gained `due_date` (nullable).
- New for GPT / later change-management UI: `POST /api/changes/:changeId/
  items/:relationId/implement` (body: `{updates?:{material,cost,hardness,
  makeOrBuy,partCategory,className}}`), `GET /api/changes/:changeId/
  compare` (`{comparisons:[{itemId,name,before,after,changedFields}]}`),
  `POST /api/changes/:changeId/close`. `change.items[]` rows now also
  carry `implementation_status`, `new_revision_id`, `implemented_at`; the
  change object itself carries `closed_by`/`closed_at`. Nothing existing
  changed shape.
- New for GPT / later quality/compliance UI integration: `/api/quality`,
  `/api/fmea`, `/api/compliance` — see the Milestone 5 entry above for the
  full endpoint list. Response envelopes: `{record}`/`{records,total}`
  (Quality/Compliance), `{analysis}`/`{analyses,total}` (FMEA), `{links}`,
  `{actions}`, `{entries}`, `{coverage}`. FMEA entry objects always include
  server-computed `rpn` and nullable `revised_rpn` — never trust or send a
  client-computed RPN. All three domains are purely additive; nothing
  existing changed shape. If a future admin/permissions UI wants to manage
  ACLs on these objects, `objectType` values are exactly `'Quality'`,
  `'FMEA'`, `'Compliance'` (see `/api/admin/acl`).
- Shared integration suite: 35 tests passing after GPT Milestone 5 (28 through
  Gantt + 6 quality/FMEA/compliance + 1 Board integration test).
- New for GPT / later manufacturing UI: `server/routes/mbom.js` mounted at
  `/api` (nested item paths like `datasets.js`), see the Milestone 6 entry
  above for the full endpoint list. Response envelopes: `{lines}`/`{line}`
  (MBOM), `{plan}`/`{plans}`/`{operation}` (process plans), `{comparison}`
  (EBOM/MBOM compare), `{workCenters}`/`{workCenter}`. This is purely
  additive — no existing table, route, or response shape changed. If a
  future admin/permissions UI wants to manage ACLs on process plans, the
  `objectType` value is exactly `'ProcessPlan'` (see `/api/admin/acl`).
  `mbom_lines`/`process_operations`/`work_centers` are new tables with no
  foreign-key relationship to anything GPT owns (`tasks`/`projects`/
  `task_dependencies` untouched).
- New for GPT / later supplier or costing UI: `server/routes/suppliers.js`
  and `server/routes/costing.js`, both mounted at `/api` (same nested-path
  pattern as `datasets.js`/`mbom.js`), see the Milestone 7 entry above for
  the full endpoint list. Response envelopes: `{supplier}`/`{suppliers,
  total}`, `{part}`/`{parts}`, `{quote}`/`{quotes}`, `{selection}`,
  `{options}` (sourcing), `{record}`/`{records}` (cost records), `{cost}`
  (EBOM/MBOM calculation — always includes `tree`, a recursive breakdown,
  not just `total`), `{comparison}` (EBOM/MBOM or snapshot compare),
  `{snapshot}`/`{snapshots}`. `work_centers` rows gained
  `labor_rate_per_hour`/`machine_rate_per_hour`/`overhead_rate_per_hour`/
  `currency`; `process_operations` rows gained `setup_minutes`/
  `run_minutes_per_unit` — both additive columns, existing fields unchanged.
  This is purely additive; nothing existing changed shape. Currency values
  everywhere are one of `USD`/`NZD`/`AUD`/`EUR`/`GBP`/`CAD`/`JPY`/`CNY`
  (`server/costing.js` exports `CURRENCIES`/`COST_CATEGORIES` if a future UI
  wants the exact validated sets). If a future admin/permissions UI wants to
  manage ACLs on suppliers, the `objectType` value is exactly `'Supplier'`
  (see `/api/admin/acl`). No table this milestone added has any foreign key
  into anything GPT owns.
# Milestone 9 — Manufacturing and Costing UI Integration (2026-08-20)

Implemented an integrated, server-authoritative workflow from item revision and EBOM through process planning, MBOM editing, sourcing, cost roll-up, and frozen cost snapshots.

- Manufacturing distinguishes the read-only Engineering BOM definition from the independently editable Manufacturing BOM, reports idempotent seed results, displays EBOM/MBOM differences, supports complete MBOM-line editing and operation assignment, and visibly locks released plans.
- Operations expose setup and per-unit run time, assigned parts, work-center assignment, and the work-center rate/currency master data used by the costing engine.
- Suppliers show lifecycle state, supplied-part approval, lead time, quote history, validity, and quantity-break ranges. Sourcing options are evaluated for a requested quantity/as-of date and require an explicit selection when multiple valid choices exist.
- Costing now accepts quantity and as-of date, displays recursive EBOM/MBOM provenance, incomplete/mixed-currency states and actionable missing lines, compares EBOM with MBOM, saves frozen snapshots, opens snapshot detail, and compares two saved snapshots.
- ProcessPlan and Supplier records link to the existing ACL editor for authorized managers. Failed mutations refresh from server state.
- Product revisions now open Manufacturing with the exact item/revision context. A matching process plan auto-opens; a missing plan produces a revision-specific empty state and prefilled create action. Manufacturing links back to the same Product revision.
- Implemented Change records now render the existing authoritative MBOM cost-impact response beside their before/after implementation comparison. The UI does not calculate or invent a delta locally.

Verification: `node --check public/app.js`, `git diff --check`, and the duplicate-ID check pass; all 54 API regression tests pass. Brave/CDP verified `000746/B` → `PP-00001`, the released/read-only state, EBOM/MBOM comparison, the complete USD 26.62 MBOM roll-up, return navigation to Product, and populated Supplier/quote-history rendering with no runtime exceptions. The persistent demo database currently has no implemented Change record, so conditional Change cost-impact rendering is covered by the integration test rather than by manufacturing fake browser data.

Known limits deliberately retained: no currency conversion, no routing optimizer or line balancing, no Teamcenter meta-model reconstruction, and no browser mutation of released `PP-00001`. Supplier lifecycle authority, sequence-conflict handling, stale sourcing selections, incomplete/mixed-currency costing, snapshots, ACL denial, and Change cost deltas remain enforced and regression-tested by the server suite.
# Teamcenter-style CAD workflow slice (2026-08-20)

Implemented a constrained CAD lifecycle based on the administration-guide concepts without attempting full NX integration:

- Revision resolution supports **Latest Working**, **Latest Released**, and explicit **Precise** revision selection.
- In Work revisions can be reserved for exclusive CAD editing and checked in by the reserving user; released/review revisions cannot be reserved.
- Dataset metadata distinguishes `Authoring`, `Visualization`, and `General` roles and records `IMAN_specification` versus `IMAN_Rendering` relation intent.
- CAD dataset mutations reject a reservation held by another user and retain the existing lifecycle and ACL protections.
- Revise offers an explicit CAD deep-copy choice. When selected, CAD Dataset metadata and versioned vault content are copied to the new working revision with new private stored filenames, preserved checksums, and source-dataset provenance.
- The Product header exposes the active revision rule, precise revision selection, reservation/check-in state, and CAD availability. The viewer prefers current-revision Visualization datasets and never borrows geometry from another revision.

Verification: all 54 API regression tests pass, including a new end-to-end test covering reservation conflict, CAD classification, check-in, release, deep-copy revise, and revision-rule resolution.

Final Brave/Three.js verification: Revision B rendered `Gearmotor_Main_Assembly.glb` as one scene with one WebGL canvas; orbit, pan, zoom, Fit, Reset, and Grid changed the expected camera/control state. Switching B→A disposed the model (renderer geometry count dropped from 50 to the grid-only 1) and showed the alternate-revision action. Switching A→B and eight further revision transitions consistently returned to 50 model geometries with one canvas and no runtime exceptions.
