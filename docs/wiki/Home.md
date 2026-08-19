# Teamcenter X — Wiki

A personal learning/training project: recreating core Siemens Teamcenter (PLM)
functionality to understand how the real product works under the hood.

This is not affiliated with or endorsed by Siemens. It's a study project.

## Contents

1. [Getting Started](01-getting-started.md) — project goals, scope, how to use this wiki
2. [Teamcenter Concepts](02-teamcenter-concepts.md) — glossary of core PLM/Teamcenter domain concepts
3. [Architecture](03-architecture.md) — current application, data, security and storage design
4. [Roadmap](04-roadmap.md) — what's being built, in what order
5. [Decisions](decisions/) — architecture decision records (ADRs)
6. [Glossary](06-glossary.md) — quick-reference term lookup (short definitions, links back to Concepts)
7. [Sources](07-sources.md) — reference material used to research this project
8. [Scribd Downloader](08-scribd-downloader.md) — how Scribd serves documents + the extension built to save one as PDF
9. [UI Reference Images](09-ui-reference-images.md) — 40 screenshots of the real Active Workspace UI
10. [Application UI](10-ui-prototype.md) — functional Active Workspace-style screens and legacy visual prototype
11. [3D Model Reference Catalog](11-3d-model-reference-catalog.md) — external model candidates and proposed PLM import mapping
12. [Current Capabilities](12-current-capabilities.md) — what is persistent today and what remains simulated
13. [API Reference](13-api-reference.md) — authenticated item, BOM and dataset endpoints

## How this wiki is organized

- **Numbered pages** (`01-`, `02-`, ...) are read in order for onboarding.
- **decisions/** holds one file per significant design decision, numbered sequentially.
- Domain knowledge (what real Teamcenter does) is kept separate from this project's
  own design (what *this* recreation does), so it's clear which is which.
