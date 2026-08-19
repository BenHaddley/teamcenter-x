# Getting Started

## Purpose

This project recreates core Siemens Teamcenter (PLM) functionality, for
personal learning and training. The goal is to understand the domain model
and workflows well enough to reimplement a useful subset of them.

## Current scope

The first platform foundation covers:

- authenticated users and role-gated mutations;
- Items, Item Revisions and lifecycle states;
- searchable Explorer and object detail;
- persistent BOM structures and where-used navigation;
- versioned Dataset files in a private vault; and
- application audit events and isolated integration tests.

Workflow, change management, requirements, scheduling and specialist PLM
modules are represented visually but are not yet persistent. See
[Current Capabilities](12-current-capabilities.md) for the exact boundary.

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

Run the integration suite with:

```sh
npm test
```

Tests create a separate temporary database and file vault, then remove them.

## Demo accounts

| User | Password | Role |
|---|---|---|
| `ed` | `password` | Designer |
| `a7b98b05` | `password` | Designer |
| `engineer` | `password` | Engineer |
| `manager` | `password` | Manager |

Use the role accounts to exercise the Engineering Release workflow. Its tasks
move from the submitting Designer to Engineer and then Manager inboxes.

If port 3000 is already occupied, stop the existing application process before
starting another server. Do not run two development instances against the same
SQLite file.

## Local storage

| Data | Default location | Override |
|---|---|---|
| SQLite database | `data/teamcenter.db` | `TCX_DATABASE_PATH` |
| Dataset vault | `data/vault/` | `TCX_VAULT_PATH` |

Vault files have randomized private names. Access them through the authenticated
download or preview endpoints, not directly from the filesystem.
