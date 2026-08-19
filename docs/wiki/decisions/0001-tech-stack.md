# ADR-0001: Tech stack — Node + Express + SQLite + vanilla JS

Status: Accepted

Date: 2026-08-19

## Context

The recreation needs a small, runnable-anywhere stack for a learning project
that models Item/Revision/Dataset/BOM relations and mirrors the observed TC X
client shape (REST API + browser SPA). No system packages are assumed (no
passwordless sudo), and the machine already has Node.js ≥ 22.5.

## Decision

- **Language/runtime:** Node.js (ES modules).
- **Backend:** Express 4, REST JSON API under `/api/*`.
- **Database:** SQLite via the built-in `node:sqlite` module (WAL mode) —
  no native compilation, no `better-sqlite3` dependency.
- **Frontend:** vanilla HTML/CSS/JS SPA served by Express from `public/`,
  no bundler/build step.

## Consequences

- Zero native dependencies; `npm install` is the only setup step.
- SQLite is adequate for the single-user learning scope; migrating to
  Postgres later would be a contained change since the schema is small.
- The frontend stays dependency-free, keeping the observable TC X UI
  structure easy to compare side by side.