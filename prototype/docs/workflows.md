# Teamcenter X (Active Workspace) - Rebuilt Workflows

Reference for the user flows implemented in this prototype. Each flow maps to
the pages and the interactions you can try.

## UI map

| Page | File | Purpose |
| --- | --- | --- |
| Home | `index.html` | Landing: task cards, recent items |
| Search | `search.html` | Faceted search + results table |
| Item | `item.html` | Object view: command bar, tabs, BOM, properties |
| Inbox | `inbox.html` | Workflow tasks (approve/reject) |

Global chrome (`js/header.js`): top bar with global search + left icon rail.
`js/app.js`: all interactions.

## Workflow 1: Find and open an item

1. Home → click **Search** (or type in the top search bar, Enter).
2. Narrow with facets (Type / Status / Owner) or type in the results filter.
3. Click any row → opens the item page.

## Workflow 2: Edit and check out/in an item

1. Open `BOM-0001234` (Home → Recently Opened).
2. Command bar shows **Check Out** while the item is Released.
3. Check Out → confirm modal → status becomes **Checked Out**,
   **Check In** appears, owner switches to you.
4. Edit properties (Properties tab), check in with a note → status back to
   **Released**.

## Workflow 3: Explore the BOM

1. Item page → **Structure (BOM)** tab.
2. Expand/collapse the tree (folder triangles).
3. Right column shows the 3D viewer placeholder + structure details.

## Workflow 4: Approve a workflow task

1. Home → **My Inbox** (badge shows 3) or the Inbox rail icon.
2. Approve or Reject any task → modal with comment field.
3. Task leaves the list, rail badge decrements; emptying the inbox marks the
   workflow complete.

## Workflow 5: Check object state

Every status chip follows Teamcenter semantics:
**Released** (green), **In Work** / **Checked Out** (blue),
**Pending Approval** (red).

## Real UI notes (for the clone)

- Real Active Workspace rail: Home, My Inbox, My Tasks, Bookmarks, Search,
  plus a **More** flyout with admin/configuration entries.
- Item pages expose context-sensitive commands depending on access rights
  (View > Edit > Check Out > Check In > Release), driven by ACLs.
- Screenshots in `~/teamcenterx-ui-images/` (001–040) are the visual
  reference for colors/layout (Siemens blue `#005EB8`, white cards, gray
  `#d9dce1` borders).