# Application UI and visual prototype

*Date: 2026-08-19. A dependency-free static prototype of the Teamcenter X
(Active Workspace) web client, rebuilt from the documented UI structure and
the [reference images](09-ui-reference-images.md).*

## Location

`prototype/` — plain HTML/CSS/JS, no build step. Run:

```bash
cd prototype && python3 -m http.server 8456
# open http://127.0.0.1:8456/  (use 127.0.0.1, server binds IPv4)
```

## Pages

| Page | File | Purpose |
| --- | --- | --- |
| Home | `index.html` | Welcome, task cards, recent items table |
| Search | `search.html` | Faceted search (Type/Status/Owner) + clickable results |
| Item | `item.html` | Command bar, Check Out/In, tabs, expandable BOM tree, 3D viewer |
| Inbox | `inbox.html` | Workflow tasks: approve/reject with comments |

## Files

- `css/awc.css` — the design system: Siemens blue `#005EB8`, white cards,
  gray `#d9dce1` borders, chips, modals, toasts, tabs, tables.
- `js/header.js` — shared chrome (top bar, global search, left icon rail
  with inbox badge) injected on every page.
- `js/app.js` — interactions: tabs, tree toggle, facet filtering,
  checkout state machine, inbox approve/reject, modals/toasts.
- `docs/workflows.md` — the rebuilt user flows (numbered below).

## Workflows implemented (see `docs/workflows.md` for details)

1. Find and open an item (home → search → facets → click row).
2. Edit an item: Check Out → modal → status flips → edit properties →
   Check In with note.
3. Explore the BOM tree (expand/collapse) with structure details panel.
4. Approve/reject workflow tasks in the Inbox (rail badge decrements).
5. Object state semantics: Released (green), In Work/Checked Out (blue),
   Pending Approval (red).

## Functional application

The application served by `npm start` lives in `public/` and is backed by the
Express and SQLite services in `server/`. Its currently functional screens are:

| Screen | Persistent behavior |
|---|---|
| Login | Session creation, verification, logout and legacy password upgrade |
| Home | Database-backed recent objects, favorites, tasks and discussions |
| Explorer | Search, type/status filters, pagination, item creation and editing |
| Product | Item/revision loading, BOM selection and inline editing, revision creation and where-used |
| Attachments | Dataset upload, versions, previews, downloads and deletion |
| Inbox | Role-assigned workflow tasks, progress, approval, rejection and rework |
| Changes | Persistent records, related revisions, BOM impact and review decisions |
| Schedule | Shared List/Gantt/Board views, persistent date and status editing, milestones, progress, filters and dependencies |

Requirements and Schedule data is stored by the server. Gantt dates and Board
statuses are editable against the same persistent task records.

## Legacy visual prototype

The separate `prototype/` application is a static mock for look-and-feel and workflow reasoning
only. The actual recreation (`public/` + `server/`) implements real
behavior; the prototype's CSS is the visual target for the recreation's
frontend.

## Visual targets from the reference images

- Card-style panels with outline borders, configurable page layout
  (Teamcenter 2312+ restyle).
- Command bar with context-sensitive actions that change with object
  state (View → Edit → Check Out → Check In → Release), mirroring ACL
  semantics in the real product.
