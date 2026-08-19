# Teamcenter Concepts

Background on how the real Siemens Teamcenter product models data and
workflow. This is the domain knowledge to recreate — not this project's own
design (see [Architecture](03-architecture.md) for that).

## Core data model

### Item / Item Revision
The central object in Teamcenter. An **Item** represents something you design,
build, or manage (a part, assembly, document, etc.) and has a persistent
identity over its lifetime. An **Item Revision** captures a specific version
of that item — most edits happen at the revision level, not the item level.
Revisions are typically labelled A, B, C... or numerically.

### Dataset
A container that associates a **named reference** (an actual file — CAD
model, PDF, spreadsheet) with an Item Revision. A single Item Revision can
own multiple datasets (e.g. a CAD dataset and a PDF dataset for the same
drawing).

### Form
A structured set of attributes (metadata) attached to an object — Item,
Item Revision, or others — used to capture business data beyond the built-in
fields (e.g. material, weight, supplier).

### BOM / BOM Line / Structure
A **Bill of Materials** represents how items are composed of other items.
A **Product Structure** (or "BVR" — BOM View Revision) is a tree of
**BOM Lines**, each pointing to an Item Revision, with quantity and
find-number metadata. Structures can have multiple configurations
("BOM Views") for the same top-level item.

### Relations
Named, typed links between objects (e.g. `TC_Attaches`, `IMAN_specification`)
that Teamcenter uses instead of ad-hoc foreign keys. Relations are how
datasets attach to revisions, how revisions attach to items, etc.

## Lifecycle & process

### Workflow
A configurable process (a directed graph of tasks — review, approve, sign
off) that objects move through. Workflows are defined as **process
templates** and instantiated per object or object set.

### Release status / Revision rule
Objects carry a **release status** (e.g. In Work, Released, Obsolete).
A **Revision Rule** determines which revision of each item is "seen" when
navigating a structure — e.g. "latest working" vs "latest released" — so the
same BOM can present differently depending on context.

### Change Management (ECN/ECR)
Formal change objects (**Engineering Change Request/Notice**) that capture
why a change was made, link to affected items, and drive re-revisioning
through a workflow — providing an audit trail.

## Access & organization

### Access Control (ACLs)
Fine-grained, rule-based access control ("ACL rules" evaluated against
object type, status, group, role, project) rather than simple owner/group
permissions.

### Groups, Roles, Projects
Users belong to **Groups** (organizational units) and hold **Roles** within
them (e.g. Designer, Reviewer). **Projects** are a cross-cutting way to scope
visibility of data to a team, independent of group/role.

### Folders vs. structure
Teamcenter distinguishes **organizational folders** (like a filesystem, for
finding things) from **product structure** (the BOM tree, which represents
engineering composition) — the same item can appear in both, for different
reasons.

## Search & classification

### Classification
A separate hierarchy (Classification Standard Taxonomy — "ICOs" / classes)
used to categorize and find parts by engineering attributes, independent of
where they sit in any BOM.

### Saved searches / Query Builder
Structured, reusable queries over the data model, as an alternative to
full-text search.

## Worked example (from a live Teamcenter session)

Observed in a Siemens Teamcenter 2412 web client session (`tc_xrt_Content`
XRT page), Revision Rule set to **Latest Working**:

**Item 000970 "Torque Arm.asm" (Rev A)** — an assembly, one BOM child:

| Item | Revision | Qty | Name |
|---|---|---|---|
| 000970 | A | 1 | Torque Arm.asm |
| 000971 | A | 1 | Torque Arm_O.par |

Both items shared the same property shape — ID, Revision, Name, Description,
Part Number, Has Open Task, Release Status, Date Released, Date Modified,
Checked-Out / Checked-Out By, Part Category, Owner, Class, Cost, Hardness,
Make or Buy, Material — with most fields empty except ID, Revision, Name,
Date Modified, and Owner. This matches the [Item / Item
Revision](#item--item-revision) model above: the assembly (`.asm`) and its
child part (`.par`) are separate Items, linked via a BOM line rather than
being one object, and neither had been through a release workflow yet
(Release Status / Date Released both blank) — consistent with "Latest
Working" rather than "Latest Released" being the active revision rule.

Client navigation observed: left nav (Discussions, Explorer, Properties,
Preview, Inbox, Favorites, Quick Access) and header tabs (Overview, Where
Used, History, Tasks) — "Where Used" is the reverse-BOM lookup (what
assemblies reference this item), "History" is per-object audit/version
history, distinct from workflow Tasks.

**Product versions seen in the same environment**: Teamcenter (Unified
server) 2412.0001, NX 2312.1700, Solid Edge 2024, Teamcenter Visualization
2312 — useful as a rough target for "what a current Teamcenter deployment
looks like," separate from the 2004-era [admin guide](07-sources.md) source.

## Notes for this recreation

_Use this section to note which of the above you're implementing, simplifying,
or skipping, and why. Cross-link to [decisions/](decisions/) where a real
decision was made._
