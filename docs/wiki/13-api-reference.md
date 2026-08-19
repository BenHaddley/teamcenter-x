# API reference

All endpoints except login require:

```http
Authorization: Bearer <session-token>
```

JSON endpoints use `Content-Type: application/json`. Errors have the form:

```json
{"error":"human-readable message"}
```

## Authentication

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/login` | Create a session from username/password |
| GET | `/api/auth/me` | Resolve the active session user |
| POST | `/api/auth/logout` | Revoke the active session |

## Home and items

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/home` | Authenticated | Dashboard objects and user |
| GET | `/api/items` | Authenticated | Search/filter/paginate latest revisions |
| POST | `/api/items` | Designer | Create Item and revision A |
| GET | `/api/items/:itemId` | Authenticated | Item, revisions, datasets, BOM and audit |
| PATCH | `/api/items/:itemId` | Designer | Edit Item properties |
| POST | `/api/items/:itemId/revisions` | Designer | Create next working revision and copy BOM |
| PATCH | `/api/items/:itemId/revisions/:revision/status` | Manager | Apply valid lifecycle transition |
| GET | `/api/items/:itemId?rule=Latest%20Working` | Authenticated | Resolve the displayed revision using Latest Working or Latest Released; `revision=` selects Precise |
| GET | `/api/items/:itemId/revision-rules` | Authenticated | List supported revision rules |
| POST | `/api/items/:itemId/revisions/:revision/reserve` | Designer | Reserve an In Work revision for exclusive CAD editing |
| POST | `/api/items/:itemId/revisions/:revision/check-in` | Designer | Check in a revision reserved by the current user |
| GET | `/api/items/:itemId/where-used` | Authenticated | Resolve parent structures |

Item search query parameters are `q`, `kind`, `status`, `limit` and `offset`.
The maximum page size is 200.

## BOM

| Method | Path | Permission | Purpose |
|---|---|---|---|
| POST | `/api/items/:itemId/revisions/:revision/bom` | Designer | Add component |
| PATCH | `/api/items/:itemId/revisions/:revision/bom/:lineId` | Designer | Edit quantity/find number |
| DELETE | `/api/items/:itemId/revisions/:revision/bom/:lineId` | Designer | Remove component |

Released parent revisions return `409 Conflict` for every mutation.

## Datasets and files

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/items/:itemId/revisions/:revision/datasets` | Authenticated + Dataset Read ACL | List readable Datasets and versions |
| POST | `/api/items/:itemId/revisions/:revision/datasets` | Designer | Create Dataset with first file |
| GET | `/api/datasets/:datasetId` | Authenticated + Dataset Read ACL | Dataset metadata and versions |
| PATCH | `/api/datasets/:datasetId` | Designer + Dataset Modify ACL | Edit Dataset name/type |
| POST | `/api/datasets/:datasetId/files` | Designer + Dataset Modify ACL | Add file version |
| DELETE | `/api/datasets/:datasetId` | Designer + Dataset Delete ACL | Delete Dataset and stored files |
| GET | `/api/dataset-files/:fileId/download` | Authenticated + Dataset Read ACL | Download original content |
| GET | `/api/dataset-files/:fileId/preview` | Authenticated + Dataset Read ACL | Inline text/image/PDF preview |
| GET | `/api/dataset-files/:fileId/viewable` | Authenticated + Dataset Read ACL | Inspect native/convertible/ready/failed/unsupported 3D state |
| POST | `/api/dataset-files/:fileId/viewable` | Designer + Dataset Read ACL | Request/retry a cached GLB derivative, or return native reference |
| GET | `/api/model-derivatives/:derivativeId/download` | Authenticated + source Dataset Read ACL | Retrieve a validated generated GLB |

Uploads use the raw file bytes as the request body and these headers:

```http
Content-Type: model/stl
X-File-Name: bracket.stl
X-Dataset-Name: Bracket master model
X-Dataset-Kind: CAD Model
X-CAD-Role: Authoring
X-Relation-Type: IMAN_specification
```

`X-File-Name` is required. Dataset name and kind default from the filename and
`Document` when omitted. CAD roles default to `Visualization` for GLB/glTF/JT
and `Authoring` for other CAD formats; their default relations are
`IMAN_Rendering` and `IMAN_specification` respectively. The limit is 25 MB.

## Workflows and Inbox

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/workflows/templates` | Authenticated | List process templates and ordered steps |
| POST | `/api/workflows/instances` | Designer | Start a process on an In Work revision |
| GET | `/api/workflows/inbox` | Authenticated | List open tasks assigned to the current user/role |
| GET | `/api/workflows/instances/:instanceId` | Authenticated | Process target, tasks and decision history |
| POST | `/api/workflows/tasks/:taskId/claim` | Assigned user/role | Claim an open task |
| POST | `/api/workflows/tasks/:taskId/decision` | Assigned user/role | Approve, reject or rework with a comment |

Starting a process changes its target revision from `In Work` to `In Review`.
Final approval changes it to `Released`; rejection or rework returns it to
`In Work`. Only one active workflow is allowed for a revision.

## Projects and schedule tasks

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/schedules/projects` | Authenticated | List projects and assignable users |
| POST | `/api/schedules/projects` | Designer | Create a minimal schedule project |
| GET | `/api/schedules/tasks` | Authenticated | List/filter active schedule tasks |
| POST | `/api/schedules/tasks` | Designer | Create a task |
| GET | `/api/schedules/tasks/:taskId` | Authenticated | Read one task |
| PATCH | `/api/schedules/tasks/:taskId` | Designer | Partially update a task |
| DELETE | `/api/schedules/tasks/:taskId` | Designer | Archive a task |
| GET | `/api/schedules/tasks/:taskId/dependencies` | Authenticated | List predecessors and successors |
| POST | `/api/schedules/tasks/:taskId/dependencies` | Designer | Add a predecessor to the task |
| DELETE | `/api/schedules/tasks/:taskId/dependencies/:dependencyId` | Designer | Remove a dependency |

Task filters are `project`, `status`, `assignee`, and `timing`, where timing is
`overdue` or `upcoming`. Dates are calendar values in `YYYY-MM-DD` form and are
not timezone-shifted. An end date before its start date is rejected.

Task lists also return a flat `dependencies` array for the returned active
tasks. Dependency records expose public predecessor/successor task IDs,
`dependency_type`, `active`, and a computed `conflict` flag. Milestone 3
supports `Finish-to-Start` within one project. It preserves dates rather than
automatically rescheduling a conflicting successor.

The Schedule Gantt consumes this same list response. Drag and resize operations
persist through `PATCH /api/schedules/tasks/:taskId`; there is no Gantt-only
endpoint or duplicate timeline state.

The Schedule Board also consumes this response and changes only `status` through
the same PATCH endpoint. When filters hide one endpoint of a dependency, the
flat `dependencies` array retains active edges touching a visible task so Board
and Gantt can continue displaying its conflict warning.

## Change management

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/changes` | Authenticated | List/search/filter changes (`q`, `status`, `type`) |
| POST | `/api/changes` | Designer | Create a Problem Report, Change Request or Change Notice |
| GET | `/api/changes/:changeId` | Authenticated | Change, revisions, reviews and audit history |
| PATCH | `/api/changes/:changeId` | Designer | Edit a Draft/Open change |
| POST | `/api/changes/:changeId/items` | Designer | Link an Affected or Solution item revision |
| DELETE | `/api/changes/:changeId/items/:relationId` | Designer | Unlink a revision |
| GET | `/api/changes/:changeId/impact` | Authenticated | Calculate direct BOM and where-used impact |
| POST | `/api/changes/:changeId/submit` | Designer | Begin Engineering and Quality review |
| GET | `/api/changes/reviews/inbox` | Authenticated | Reviews assigned to the current user/role |
| POST | `/api/changes/reviews/:reviewId/decision` | Assignee | Approve, reject or rework |

`change_id` is auto-numbered per type: `PR-`, `CR-`, `CN-` + a zero-padded
sequence. At least one Affected revision is required before submission.
Engineering review is routed to an Engineer and quality approval to a Manager.
Rework returns the change to Open; rejection closes it as Rejected.

## Quality, FMEA and compliance

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/quality` | Authenticated | List/search/filter quality records (`q`, `status`, `type`, `severity`) |
| POST | `/api/quality` | Designer | Create an Issue, Defect, or Nonconformance |
| GET | `/api/quality/:qualityId` | Authenticated | Record, links, actions and audit history |
| PATCH | `/api/quality/:qualityId` | Designer | Edit title/description/root cause (locked once Closed) |
| POST | `/api/quality/:qualityId/status` | Designer | Apply a valid lifecycle transition |
| POST | `/api/quality/:qualityId/links` | Designer | Link an Item, Requirement, Change, or Dataset |
| DELETE | `/api/quality/:qualityId/links/:linkId` | Designer | Remove a link |
| POST | `/api/quality/:qualityId/actions` | Designer | Add a Containment/Corrective/Preventive action |
| PATCH | `/api/quality/actions/:actionId` | Designer | Update an action's status |
| GET | `/api/fmea` | Authenticated | List/search FMEA analyses |
| POST | `/api/fmea` | Designer | Create an FMEA |
| GET | `/api/fmea/:fmeaId` | Authenticated | Analysis, entries (with actions) and links |
| PATCH | `/api/fmea/:fmeaId` | Designer | Edit title/description/status |
| POST | `/api/fmea/:fmeaId/entries` | Designer | Add a failure mode (S/O/D 1–10; RPN calculated server-side) |
| PATCH | `/api/fmea/entries/:entryId` | Designer | Edit fields/ratings; optional revised S/O/D recalculates revised RPN |
| DELETE | `/api/fmea/entries/:entryId` | Designer | Remove a failure mode |
| POST | `/api/fmea/entries/:entryId/actions` | Designer | Add a recommended action |
| PATCH | `/api/fmea/actions/:actionId` | Designer | Update an action's status |
| POST/DELETE | `/api/fmea/:fmeaId/links[...]` | Designer | Link/unlink Item, Requirement, Change, Quality, or Project |
| GET | `/api/fmea/entries/high-risk?threshold=100` | Authenticated | Entries at or above threshold, using revised RPN when present |
| GET | `/api/compliance` | Authenticated | List/search compliance records, each with `coveragePercent` |
| POST | `/api/compliance` | Designer | Create a standard/regulation/policy record |
| GET | `/api/compliance/:complianceId` | Authenticated | Record, evidence and computed coverage |
| PATCH | `/api/compliance/:complianceId` | Designer | Edit record fields |
| POST/DELETE | `/api/compliance/:complianceId/requirements[...]` | Designer | Map/unmap a requirement as an obligation |
| POST/DELETE | `/api/compliance/:complianceId/evidence[...]` | Designer | Attach/remove Verification, Dataset, Item, or Change evidence |
| GET | `/api/compliance/:complianceId/coverage` | Authenticated | `{total, mapped, verified, failed, unverified, missingEvidence, coveragePercent, obligations}` |

All three domains share `server/links.js` (the same polymorphic link model as
Requirements, generalized to `object_links(source_type, source_id,
target_type, target_id, relation)`) and `hasObjectAccess` from
`server/acl.js` for ACL enforcement — see [Architecture](03-architecture.md).
RPN = Severity × Occurrence × Detection, computed server-side; client-submitted
`rpn` values are ignored. Quality closure requires a recorded root cause, every
linked action at `Done`, and any `ResolvedBy`-linked Change to be past Draft/
Open/In Review/Rejected. Compliance coverage treats a requirement's own
verification/evidence as the source of truth rather than duplicating it.

## Manufacturing (MBOM)

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/items/:itemId/revisions/:revision/mbom` | Authenticated | List MBOM lines for the revision |
| POST | `/api/items/:itemId/revisions/:revision/mbom` | Designer | Add an MBOM line (`childItemId`, `childRevision`, `quantity`, `findNumber`, `sequence`, `operationId`, `notes`) |
| PATCH | `/api/items/:itemId/revisions/:revision/mbom/:lineId` | Designer | Edit quantity/find number/sequence/notes/operation |
| DELETE | `/api/items/:itemId/revisions/:revision/mbom/:lineId` | Designer | Remove an MBOM line |
| POST | `/api/items/:itemId/revisions/:revision/mbom/seed-from-ebom` | Designer | Bulk-create MBOM lines from the revision's EBOM; idempotent for already-seeded lines |
| GET | `/api/items/:itemId/revisions/:revision/mbom/compare` | Authenticated | `{ebomOnly, mbomOnly, matched, summary}` |
| GET | `/api/process-plans` | Authenticated | List/search process plans (`itemId`, `status`) |
| POST | `/api/process-plans` | Designer | Create a plan for an item revision (`itemId`, `revision`, `name`, `description`) |
| GET | `/api/process-plans/:planId` | Authenticated | Plan with ordered operations |
| PATCH | `/api/process-plans/:planId` | Designer | Edit name/description/status |
| POST | `/api/process-plans/:planId/operations` | Designer | Add an operation (`sequence`, `name`, `description`, `workCenterId`, `standardTimeMinutes`) |
| PATCH | `/api/process-operations/:operationId` | Designer | Edit an operation |
| DELETE | `/api/process-operations/:operationId` | Designer | Remove an operation |
| GET | `/api/work-centers` | Authenticated | List work centers (`?active=true` to filter) |
| POST | `/api/work-centers` | Manager | Create a work center (`code`, `name`, `department`, `description`) |
| PATCH | `/api/work-centers/:workCenterId` | Manager | Edit a work center |

Released item revisions and released process plans return `409 Conflict` for
every MBOM/operation mutation, mirroring EBOM immutability. `PATCH` on a
process plan calls `hasObjectAccess(user, 'ProcessPlan', id, 'Modify')` after
the Designer role gate, the same pattern used across every other domain.
MBOM lines seeded from EBOM carry `source_bom_line_id`; manufacturing-only
additions (e.g. consumables) have it `null`.

## Suppliers and sourcing

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/suppliers` | Authenticated | List/filter suppliers (`status`, `approved`, `q`) |
| POST | `/api/suppliers` | Designer | Create a supplier (Manager required if `status` is already `Approved`) |
| GET | `/api/suppliers/:supplierId` | Authenticated | Supplier, its supplied parts and audit history |
| PATCH | `/api/suppliers/:supplierId` | Designer + Supplier Modify ACL | Edit supplier fields (Manager required to change `status` to `Approved`) |
| POST | `/api/suppliers/:supplierId/parts` | Designer | Add a supplier-part relationship (`itemId`, `revision?`, `supplierPartNumber`, `leadTimeDays`, `minOrderQuantity`, `approved`, `preferred`) |
| GET | `/api/suppliers/:supplierId/parts` | Authenticated | List a supplier's parts |
| PATCH | `/api/supplier-parts/:partId` | Designer | Edit a supplier-part relationship |
| DELETE | `/api/supplier-parts/:partId` | Designer | Remove a supplier-part relationship |
| POST | `/api/supplier-parts/:partId/quotes` | Designer | Add a quote (`currency`, `status`, `reference`, `validFrom`, `validTo`, `breaks:[{minQuantity,unitCost}]`) — never edits a prior quote |
| GET | `/api/supplier-parts/:partId/quotes` | Authenticated | List a part's quotes, newest first |
| GET | `/api/quotes/:quoteId` | Authenticated | Quote detail with breaks |
| PATCH | `/api/quotes/:quoteId/status` | Designer | Change quote status only (Draft/Received/Accepted/Rejected/Expired) |
| GET | `/api/items/:itemId/revisions/:revision/sourcing-options` | Authenticated | All supplier/quote options (`?quantity=&asOf=`), including stale ones, for comparison |
| GET | `/api/items/:itemId/revisions/:revision/sourcing-selection` | Authenticated | Current selection with its quote and a computed `stale` flag |
| POST | `/api/items/:itemId/revisions/:revision/sourcing-selection` | Designer | Select a quote (`quoteId`, optional `requireApproved`, `notes`) |
| DELETE | `/api/items/:itemId/revisions/:revision/sourcing-selection` | Designer | Clear the selection |

A `supplier_part_number` duplicate on the same supplier/item/revision returns
`409`. `leadTimeDays` must be non-negative and `minOrderQuantity` must be
greater than zero. A quote requires a valid currency (see below) and at
least one quantity break with a non-negative price; `selectBreak` always
picks the highest `minQuantity` at or below the requested quantity. Selecting
a quote with `requireApproved:true` against a non-Approved supplier returns
`409`. Product/manufacturing data (Item, EBOM, MBOM, Process Plan) is never
modified by any supplier or sourcing endpoint.

## Product costing

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/items/:itemId/revisions/:revision/cost-records` | Authenticated | List manual cost records for the revision |
| POST | `/api/items/:itemId/revisions/:revision/cost-records` | Designer | Add a cost record (`category`, `amount`, `currency`, `effectiveFrom?`, `effectiveTo?`) |
| DELETE | `/api/cost-records/:recordId` | Designer | Remove a cost record |
| GET | `/api/items/:itemId/revisions/:revision/cost` | Authenticated | `{cost:{method,quantity,asOf,tree,total,currency,completeness,mixedCurrency,warnings,missingLines}}` (`?method=EBOM\|MBOM&quantity=&asOf=`) |
| GET | `/api/items/:itemId/revisions/:revision/cost/compare` | Authenticated | `{comparison:{ebom,mbom,difference,percentDifference,comparable,note}}` |
| POST | `/api/items/:itemId/revisions/:revision/cost-snapshots` | Designer | Compute and freeze a cost result (`method`, `quantity`, `asOf?`); any client-submitted `total` is ignored |
| GET | `/api/items/:itemId/revisions/:revision/cost-snapshots` | Authenticated | List snapshots (summary fields only) |
| GET | `/api/cost-snapshots/:snapshotId` | Authenticated | Full frozen snapshot, including its breakdown tree |
| GET | `/api/cost-snapshots/compare?a=&b=` | Authenticated | Structured diff: total/completeness before/after, added/removed/changed lines |
| GET | `/api/changes/:changeId/cost-impact` | Authenticated | Per-relation before/after cost (`?method=&quantity=&asOf=`); relations with no implemented `new_revision_id` report no delta yet |

Currency codes are validated against a fixed local set (`USD`, `NZD`, `AUD`,
`EUR`, `GBP`, `CAD`, `JPY`, `CNY`) — there is no live exchange-rate lookup.
A cost is never computed by summing values in different currencies; when a
roll-up encounters more than one currency among known costs, `total` is
`null` and `mixedCurrency` is `true`. `total` is also `null` (not `0`) when
nothing in the tree has a known cost, but is the sum of whatever *is* known
when only some lines are missing — `completeness` and `missingLines`
communicate what's missing, so a partial total is never mistaken for a
complete one. Purchased-part cost prefers an explicit, non-stale sourcing
selection; with no selection it auto-resolves only when exactly one valid
approved quote exists, otherwise it reports the sourcing as ambiguous.
Manufactured-part cost reads the most recent effective `cost_records` row of
category `Manufactured Material`. MBOM roll-up adds each level's own
process-plan operation cost (from `work_centers` labor/machine/overhead
rates and `process_operations` setup/run time) on top of material cost —
this, plus manufacturing-only MBOM lines, is why MBOM and EBOM totals can
legitimately differ.

## Enterprise administration

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET/POST | `/api/admin/users` | Manager (list) / Administrator (create) | User list / create |
| PATCH | `/api/admin/users/:userId` | Administrator | Edit role/displayName/active/groups; blocks removing the last active Administrator |
| GET | `/api/admin/roles` | Manager | Fixed application roles, ranks, principal types and permissions |
| GET/POST | `/api/admin/groups` | Authenticated / Administrator | Group list / create |
| POST/DELETE | `/api/admin/groups/:groupId/members[...]` | Administrator | Add/remove membership |
| GET/POST/DELETE | `/api/admin/projects/:projectId/members[...]` | Authenticated (read) / Manager | Project membership, reusing the scheduling `projects` table |
| GET/POST/DELETE | `/api/admin/acl` | Authenticated (read) / Manager | Grant/list/revoke `acl_entries` (`objectType`, `objectId`, `principalType` ∈ User\|Group\|Role, `principalId`, `permission` ∈ Read\|Create\|Modify\|Delete\|Administer) |
| GET | `/api/admin/acl/objects` | Manager | Safe labels/IDs for objects supported by the reusable ACL picker |
| GET | `/api/admin/acl/effective` | Authenticated | Current-user explicit ACL decision (`true`/`false`) or `null` route fallback |

Deactivating a user (`active:false`) deletes their sessions immediately —
access is revoked mid-session, not just on next login.

## Lifecycle transitions

Allowed transitions are:

```text
In Work  → In Review | Obsolete
In Review → In Work | Released
Released → Obsolete
Obsolete → (terminal)
```
