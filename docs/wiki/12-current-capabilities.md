# Current capabilities

_Updated 2026-08-19. This page distinguishes persistent application behavior
from visual demonstrations._

## Functional and persistent

### Identity and security

- Login, logout and one-hour bearer sessions.
- Salted scrypt password hashes. Old demo SHA-256 hashes are upgraded after a
  successful login.
- Shared authentication middleware and role hierarchy: Viewer, Designer or
  Engineer, Manager, and Administrator.
- Designer permissions protect item, revision, BOM and dataset mutations.
- Manager permission protects lifecycle transitions.

Seeded Designer, Engineer, Manager and Administrator accounts support
multi-role workflow testing. Enterprise administration (`/api/admin/*`) adds
persistent users, groups, project membership and object-level ACLs, with a
centralized `hasObjectAccess` check reused by Requirements, Change, Quality,
FMEA, Compliance, Process Plan and Supplier mutations — an ACL entry can override the normal role
gate and produces a real 403, not just a hidden UI control. Deactivating a
user deletes their sessions immediately. The integrated Administration screen
exposes Users, Groups, scheduling Projects and explicit ACLs. Roles remain
fixed server definitions, project membership is clearly distinguished from an
enforced security boundary, and ACL decisions are distinguished from normal
route/role fallback behavior.

### Items and revisions

- Create Items with an initial `A` working revision.
- Search by ID, name, description or part number.
- Filter by object type and lifecycle status, with bounded pagination.
- Edit Item identity properties.
- Create the next revision while copying its source BOM.
- Move revisions through controlled lifecycle transitions.
- Read revision, dataset, BOM and audit history together.

### Product structures

- Add and remove BOM lines on working revisions.
- Update quantity and find number through the API or the Product structure UI.
- Prevent mutations to Released revisions.
- Resolve reverse/where-used relationships.
- Select structure rows and inspect component properties in the UI.

Recursive expansion, comparison, variants and effectivity remain future work.

### Datasets and file vault

- Attach approved engineering/document file types to a working revision.
- Keep multiple immutable file versions under one Dataset.
- Store SHA-256, original name, MIME type, size, uploader and timestamp.
- Detect matching content already stored in the vault.
- Preview text, image and PDF content.
- Download every permitted file type through authenticated endpoints.
- Render GLB and glTF CAD datasets with Three.js in the Product workspace,
  including orbit/pan/zoom, reset, fit-to-view, responsive resizing, grid
  control, progress and model/file metadata.
- Enforce Dataset Read ACLs on metadata, lists, previews and file downloads;
  authenticated users cannot bypass ACLs by guessing a file URL.
- Delete a Dataset and its files from a working revision.
- Enforce a 25 MB limit and extension allowlist.

The vault is private and ignored by Git. Existing GLB/glTF files render
in-browser. STL files convert locally to validated, cached GLB derivatives;
their source Dataset remains authoritative and its ACL protects derivative
delivery. Self-contained glTF is supported, while glTF with external resources
and native/proprietary CAD formats remain explicitly unsupported.

### Workflow and Inbox

- Reusable ordered workflow templates and persistent process instances.
- Role-routed tasks for Designer, Engineer and Manager accounts.
- Per-user Inbox, task claiming and process progress display.
- Approve, reject and send-for-rework decisions with comments.
- Decision history and workflow audit events.
- Automatic `In Work` → `In Review` transition on submission.
- Automatic release after final approval, or return to `In Work` after rework
  or rejection.

Delegate a task to another qualifying user or escalate it to a Manager, both
logged in a persistent event history. Set due dates and see computed
Overdue/Due Today/Upcoming/Completed Late status. Structured, deterministic
branching (a transition table, not a rules engine) routes decisions down
different paths — the seeded Engineering Release template demonstrates a
reject path that ends immediately and a rework path that loops back through
a "Rework Notice" step to the original submitter. Templates with no explicit
transitions keep the original linear behavior.

### Change management

- Create Problem Reports, Change Requests and Change Notices with an
  auto-numbered ID (`PR-`, `CR-`, `CN-`).
- Link and unlink Affected and Solution item revisions with dispositions.
- Calculate direct BOM children and where-used impact for affected revisions.
- Route Engineering Review to an Engineer and Quality Approval to a Manager.
- Approve, reject or return changes for rework with recorded comments.
- Lock related revisions while a change is under review.
- Change audit events for create, update, relationships, submission and review.

Execute implementation per affected/solution item — an Affected relation
creates a real next item revision (reusing the same revise logic as
`items.js`) with optional field updates; a Solution relation just marks the
relation done. Structured before/after comparison shows exactly which
revision fields changed. Closure requires status `Implementing` and every
linked relation `Done`. Requirements/schedule impact analysis remains
future work.

### Project scheduling

- Store minimal projects and schedule tasks in SQLite.
- Create, read, update, filter and archive tasks from the API and Schedule UI.
- Track project, assignee, status, calendar start/end dates, progress, priority
  and milestone state.
- Filter by project, status, assignee, overdue or upcoming work.
- Validate real calendar dates, date ordering, progress and referenced users or
  projects on the server.
- Preserve partial-update fields and force completed tasks to 100% progress.
- Add and remove persistent Finish-to-Start predecessors in the task editor.
- Retrieve flat dependency graphs with predecessors, successors and computed
  date-conflict state for future Gantt rendering.
- Reject self-links, duplicates, missing or archived tasks, cross-project links,
  unsupported types and cycles of arbitrary practical length.
- Preserve dependency history when linked tasks are archived while excluding
  archived relationships from active schedule graphs.
- Switch between List and Gantt views over the same filtered task records.
- Render task duration, progress, milestones, today, dependency arrows and
  dependency-conflict warnings on day, week or month scales.
- Drag tasks or milestones and resize either task edge; edits persist through
  the existing task PATCH API and refresh from authoritative server data.
- Restore the persisted timeline after rejected edits instead of leaving stale
  visual positions.
- Switch to a Teamcenter-style Task Board using the same filtered task feed.
- Derive columns from every valid schedule status and persist card movement via
  the existing task PATCH endpoint.
- Show project, assignee, priority, progress, milestone, due date, overdue and
  dependency-conflict state on deterministically ordered cards.
- Change status through drag/drop, the card selector, or the shared task editor;
  rejected changes refresh the authoritative Board state.

Additional dependency types, automatic date propagation, critical-path logic,
manual same-column ranking and schedule baselines remain future work.

### Requirements and traceability

- Persistent requirements with type/status/priority/revision and a
  parent/child hierarchy (circular parent assignment is rejected).
- Polymorphic traceability links to Item, Requirement, Change or Dataset,
  plus incoming-link lookup on the target.
- Frozen baselines (field snapshots immune to later edits) with
  added/removed/modified/unchanged comparison against current requirements.
- Verification records (method/status/evidence) with a coverage rollup
  (passed/failed/unverified/coverage percent).

### Quality, FMEA and compliance

- Quality records (Issue/Defect/Nonconformance) with severity, priority, root
  cause, and a real lifecycle (Open → Investigation → Containment →
  Corrective Action → Verification → Closed). Closure is blocked until root
  cause is recorded, every linked action is Done, and any linked corrective
  Change has progressed past Draft/Open/In Review/Rejected.
- Structured Containment/Corrective/Preventive actions with owner, due date
  and status — not a single free-text field.
- FMEA analyses with failure-mode entries (function, mode, effect, cause,
  controls) and Severity/Occurrence/Detection rated 1–10 each, validated and
  rejected outside that range. RPN = S×O×D is always calculated server-side;
  a client-submitted RPN is ignored. Revised ratings after mitigation produce
  a revised RPN, and high-risk filtering uses the revised value when present.
- Compliance records (standard/regulation/policy, not tied to one framework)
  that map existing Requirements as obligations and attach evidence
  (Verification, Dataset, Item, or Change) — evidence and verification are
  read from the Requirement itself rather than duplicated. Coverage rollup
  reports total/verified/failed/unverified/missing-evidence obligations,
  counted by distinct requirement so duplicate links can't inflate it.
- All three domains reuse the same polymorphic link model as Requirements
  (`object_links`, generalized from `requirement_links`) and the enterprise
  `hasObjectAccess` ACL check.

### Manufacturing (MBOM)

- MBOM lines (`mbom_lines`) nested under an item revision like EBOM, but a
  distinct structure — quantity, find number, sequence and an optional link
  to a process operation.
- `POST .../mbom/seed-from-ebom` bulk-creates MBOM lines from the revision's
  existing EBOM (`bom_lines`), tagging each with its source line for
  traceability; a second call is a no-op for lines already seeded.
- `GET .../mbom/compare` reports EBOM-only (missing from manufacturing),
  MBOM-only (manufacturing-added, e.g. consumables with no design BOM
  equivalent) and matched lines.
- Process plans (`process_plans`) attach to one item revision and hold
  sequenced operations (`process_operations`) with a work center and a
  standard time; MBOM lines can reference the operation that consumes them.
- Work centers (`work_centers`) are shared manufacturing master data,
  Manager-gated to create like other cross-cutting admin data.
- Released item revisions and released process plans are immutable for MBOM
  lines and operations respectively, mirroring the EBOM immutability rule.
- ACL-aware: `PATCH` on a process plan checks `hasObjectAccess(user,
  'ProcessPlan', id, 'Modify')` after the Designer role gate, the same
  pattern as every other domain.
- Frontend: a Manufacturing screen lists process plans and shows operations
  and MBOM lines per plan, with seed-from-EBOM, compare, and add/edit/remove
  actions, plus a Work centers dialog.

Line balancing and manufacturing feature/PMI data remain future work;
routing-level costing is covered below.

### Product costing and suppliers

- Suppliers (`suppliers`) with a validated approval lifecycle (Prospective →
  Approved / On Hold / Inactive); approving a supplier requires a Manager
  even when a Designer created it.
- Supplier-part relationships (`supplier_parts`) link a supplier to an Item
  (optionally a specific revision) with approved/preferred flags, lead time
  and minimum order quantity; more than one supplier can source the same
  part, and an identical relationship is rejected as a duplicate.
- Historical, never-overwritten quotes (`supplier_quotes`) with structured
  quantity-break pricing (`quote_breaks`) — a new price is always a new
  quote, and the server selects the applicable break for a requested
  quantity (the highest break at or below it).
- Explicit sourcing selection (`sourcing_selections`) per item revision — the
  server never silently picks the cheapest option when more than one valid
  quote exists; it reports the ambiguity instead. A selection can require an
  Approved supplier, and a selection whose quote has expired or is not yet
  valid is reported as stale rather than silently substituted.
- A centralized costing engine (`server/costing.js`, no route computes cost
  itself) resolves purchased-part cost from the sourcing selection or the
  single unambiguous approved quote, and manufactured-part cost from
  effective-dated manual cost records (`cost_records`) or, for assemblies,
  a recursive roll-up.
- EBOM roll-up (pure material cost, quantity multiplied through nested
  structure) and MBOM roll-up (material plus manufacturing-only content plus
  each level's own process-plan operation cost, computed from work-center
  labor/machine/overhead rates and operation setup/run time) are both
  server-side and return a full line-level breakdown tree, not just a total.
- Missing or ambiguous cost inputs are reported explicitly — a known partial
  total, a completeness flag, and a missing-lines list — never silently
  shown as zero or as a false "complete" total. Mixed currencies are never
  summed; the result reports `mixedCurrency` instead.
- EBOM vs MBOM comparison reports each side's total, the manufacturing-only
  and process-cost components, and a structured difference/percentage when
  both totals are known and in the same currency.
- Cost snapshots (`cost_snapshots`) freeze a full calculation — tree, total,
  currency, completeness — immune to later supplier or rate changes,
  mirroring the immutable-baseline approach already used for Requirements.
  Snapshot comparison reports total/completeness changes and added/removed/
  changed line items.
- Change cost-impact reports a before/after cost delta once a change's
  affected item has actually been implemented (a real new revision exists);
  unimplemented relations report that no delta is available yet, rather
  than a misleading zero.
- Quality records can link to a Supplier or a supplier-part relationship
  through the same polymorphic `object_links` model used elsewhere.
- ACL-aware: `PATCH` on a Supplier checks `hasObjectAccess(user, 'Supplier',
  id, 'Modify')` after the Designer role gate, the same pattern as every
  other domain.
- Frontend: a Suppliers screen (list/detail, approval, supplied parts,
  quotes) and a Cost panel inside each Manufacturing process plan (EBOM/MBOM
  cost, compare, breakdown tree, missing-cost warnings, snapshot
  create/list).

Purchase orders, invoicing, ERP/EDI integration and live currency-conversion
services are explicitly out of scope for this domain.

### Audit and validation

Create, update, revise, lifecycle, BOM, Dataset, Change, Requirement,
Workflow, Quality, FMEA, Compliance, MBOM, process-plan, supplier, quote,
sourcing and cost-record operations write audit events with actor, entity
and before/after data where applicable. Fifty-two HTTP integration tests
currently cover authorization, search, detail, where-used, mutations,
lifecycle protection, file-vault behavior, multi-role workflows, change
management, requirements/traceability, enterprise IAM/ACL enforcement,
quality/FMEA/compliance, MBOM/process plans, and suppliers/costing.

## Visual prototype only

These screens demonstrate intended layout and interactions, but their data and
actions are currently browser-local:

- dashboard summary metrics.

Refreshing the page discards changes made only within these screens.

## Not implemented

Major remaining platform modules include schedule baselines, CAD conversion,
collaboration, line balancing, service lifecycle, systems engineering, and AI
assistance. Substance/material compliance (as opposed to the process/standard
compliance already implemented) also remains future work. Purchase orders,
invoicing and ERP/procurement integration are deliberately out of scope for
product costing/suppliers, not a gap. The delivery order is tracked in the
[Roadmap](04-roadmap.md).
