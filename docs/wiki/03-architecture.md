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
| File storage | `data/` directory (DB file); dataset named references stored as paths in the DB for now | Real file vault (dataset files) is a later milestone |
| Frontend | Vanilla HTML/CSS/JS SPA, no build step | Mirrors the observed TC X shape: login page + home/welcome + scenario views |

## High-level components

- `server/index.js` — Express app entry, static serving, error handling.
- `server/db.js` — schema + seed data (owns the SQLite connection).
- `server/password.js` — password hashing shared by seed and auth.
- `server/routes/auth.js` — login / logout / me, bearer sessions in `sessions` table.
- `server/routes/items.js` — Item/BOM read endpoints (auth required).
- `public/` — the SPA (index.html, styles.css, app.js).

## Data model mapping

How this project's schema maps to the concepts in
[Teamcenter Concepts](02-teamcenter-concepts.md):

| Teamcenter concept | This project's implementation |
|---|---|
| Item / Item Revision | `items` + `item_revisions` tables (revision labels A, B, C...) |
| Dataset | `datasets` table (named reference = file name; file vault later) |
| BOM / BOM Line | `bom_lines` (parent/child revision, quantity, find number) |
| Workflow | _Not yet — roadmap item_ |
| Relations | Implicit via foreign keys for now; a named `relations` table is a later milestone |

## Diagrams

_Add as the design solidifies._