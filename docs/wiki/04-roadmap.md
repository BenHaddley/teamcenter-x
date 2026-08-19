# Roadmap

Track what's being built and in what order. Update as priorities shift.

## Now

- [x] Persistent workflow templates, instances and role-routed Inbox
- [x] Claim, approve, reject and rework decisions with comments
- [x] Workflow audit history and revision lifecycle integration
- [ ] Delegate, reassign, due-date escalation and conditional/parallel routing
- [x] Inline BOM quantity and find-number editing
- [ ] Recursive BOM expansion
- [x] Import approved 3D reference files into Items and Datasets
- [x] Authenticated GLB/glTF WebGL viewer integrated with Product Datasets

## Next

- [ ] Requirements, traceability and verification
- [x] Persistent projects, schedule tasks and task CRUD
- [x] Finish-to-Start task dependencies, cycle prevention and conflict detection
- [x] Editable Gantt with persistent move/resize and dependency connectors
- [x] Persistent status Task Board over shared schedule records
- [ ] Schedule baselines
- [x] Interactive GLB/glTF preview for existing Dataset files
- [x] Local STL-to-GLB derivative conversion pipeline and persistent cache
- [ ] Additional local CAD-to-glTF converter adapters
- [x] Enterprise user, group, role and ACL administration
- [x] Integrated Administration UI and reusable explicit ACL editor

## Completed foundation

- [x] Choose Node, Express, SQLite and vanilla JavaScript
- [x] Authentication, sessions, role middleware and password upgrades
- [x] UI reference-image catalog and Active Workspace-style application shell
- [x] Item browser/search API (Explorer-style property shape:
      ID, Revision, Name, Owner, Date Modified, ...)
- [x] Item detail with revisions, datasets, BOM and audit history
- [x] BOM navigation ("Where Used" reverse lookup)
- [x] Create items and revisions; persistent BOM mutation API
- [x] Lifecycle transition rules and immutable released structures
- [x] Shared role authorization, audit primitives and password upgrades
- [x] Explorer UI for create/edit/search with type/status filters and paging
- [x] Product workspace backed by live item/BOM data
- [x] Where-used UI and persistent BOM add/remove controls
- [x] Inline BOM line editing with client validation and persistent updates
- [x] Persistent project schedule with task CRUD, filters and date validation
- [x] Persistent task dependency graph with cycle and date-conflict validation
- [x] Filter-aware Gantt with day/week/month scales and milestone rendering
- [x] Filter-aware Task Board with persistent status drag/drop
- [x] Dataset file vault with authenticated upload/download named references
- [x] Dataset versions, SHA-256 duplicate detection, validation and previews
- [x] Product Attachments UI and dataset audit events
- [x] Isolated HTTP integration tests for database and vault mutations
- [x] Multi-role workflow and lifecycle integration tests
- [x] Change requests/notices/problem reports with affected and solution items
- [x] Role-gated change lifecycle (Draft → In Review → Approved/Rejected → Implemented)
- [x] Direct BOM/where-used impact and Engineer → Manager review routing
- [x] Change impact and approval integration tests
- [x] Change implementation execution, comparison and formal closure
- [x] Requirements, hierarchy, polymorphic traceability, baselines and
      verification coverage
- [x] Workflow delegation, escalation, due dates and structured branching
- [x] Enterprise users, groups, projects, ACLs and centralized
      `hasObjectAccess` authorization
- [x] Quality records, root cause and corrective/containment/preventive
      actions with closure gating
- [x] FMEA with server-calculated RPN, revised risk, and high-risk filtering
- [x] Compliance records with requirement mapping, evidence and coverage/gap
      rollups
- [ ] Substance and material compliance (as opposed to process/standard
      compliance above)

## Later

- [ ] Release status + revision rules (Latest Working vs Latest Released)
- [ ] Saved searches / query builder
- [x] Manufacturing planning and MBOM foundation
- [ ] Line balancing
- [x] Product costing and supplier collaboration
- [ ] Service lifecycle, serialized assets and service BOM
- [ ] Systems architecture and model-based systems engineering
- [ ] AI assistance and visual similarity search
- [ ] PostgreSQL, object storage, workers, observability and deployment tooling

For the exact implemented/simulated boundary, see
[Current Capabilities](12-current-capabilities.md).
# Current implementation note — Milestone 9

The Manufacturing and Costing UI integration is implemented. The working flow now covers EBOM-to-MBOM seeding and comparison, process plans and operations, work-center rates, supplier quote history and explicit sourcing, authoritative EBOM/MBOM cost roll-ups, and frozen snapshot comparison. Service, System, and AI domains remain outside this milestone.
# CAD lifecycle and revision configuration

A constrained Teamcenter-style CAD workflow is now implemented: revision-rule resolution, precise revision navigation, In Work reservation/check-in, authoring versus visualization Dataset roles, relation intent, current-revision visualization, and optional CAD deep-copy during revise. Native CAD authoring-tool integration and enterprise-configurable deep-copy rule administration remain future platform-fidelity work.
