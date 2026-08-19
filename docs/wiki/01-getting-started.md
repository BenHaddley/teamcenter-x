# Getting Started

## Purpose

This project recreates core Siemens Teamcenter (PLM) functionality, for
personal learning and training. The goal is to understand the domain model
and workflows well enough to reimplement a useful subset of them.

## Scope (fill in as you decide)

- [ ] Which Teamcenter modules are in scope for v1? (e.g. Item/BOM management,
      basic workflow, document/dataset management)
- [ ] Out of scope for now?

## How to use this wiki

- Start with [Teamcenter Concepts](02-teamcenter-concepts.md) if you're new to
  the domain — it explains what the real product does.
- [Architecture](03-architecture.md) and [decisions/](decisions/) describe
  *this* project's design — update them as you build.
- [Roadmap](04-roadmap.md) tracks what's next.

## Local dev setup

Requires Node.js ≥ 22.5 (uses the built-in `node:sqlite` module).

```sh
npm install
npm start        # or: npm run dev (auto-restart on change)
```

Open http://localhost:3000 — demo login: user `ed` / password `password`
(see `server/db.js` seed). The SQLite database is created at `data/teamcenter.db`
on first start.
