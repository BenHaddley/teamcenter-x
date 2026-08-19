# UI Reference Images — 40 Screenshots of Teamcenter X / Active Workspace

*Date: 2026-08-19. Collected as visual reference for rebuilding the
Teamcenter X (Active Workspace) UI in this project.*

## What's here

- **Location**: `docs/reference-ui-images/` — `001.jpg` … `040.jpg`
  (full-size, 1024–2048 px wide; ~16 MB total).
- **Manifest**: `manifest.txt` maps every file to its source URL
  (`name<TAB>dimensions<TAB>size<TAB>url`).

## How they were collected

A crawl script extracted every `<img>`/`srcset` candidate from known pages
about the Teamcenter X / Active Workspace web client, deduped WordPress
thumbnail variants by URL slug (keeping the largest variant), and filtered
junk (logos, banners, tiny thumbnails) by dimensions (≥400×250, sane
aspect ratio). Script: `/tmp/opencode/collect-tcx-images.py` (superseded
by this export).

## Sources

- Siemens Teamcenter blog: "What's new in Teamcenter" 2312 / 2406 / 2606
  posts, "A Quick Look at Teamcenter using Active Workspace" —
  `blogs.sw.siemens.com/teamcenter/`
- Siemens interactive demo "See Teamcenter X in action" —
  `resources.sw.siemens.com/en-US/demo-see-teamcenter-x-in-action/`
- Beyond PLM — "I Started The Teamcenter X SaaS PLM Trial" (2020-12)
  — richest single source (~15 full-size UI shots)
- Saratech — "Introduction to Teamcenter Active Workspace" (2020)
- tcToolbox — "Getting Started with Active Workspace" (2022)
- Emixa — "Teamcenter X: PLM Access Anywhere with Cloud SaaS" (2025)

## Coverage

Home/landing, global search + results, left icon rail, card grids,
item/object pages, property grids, BOM/tree views, 3D viewer, Inbox /
workflow tasks. The Siemens 2312+ posts show the current card-style look
(white cards, gray `#d9dce1` borders, Siemens blue `#005EB8`), which the
[prototype](10-ui-prototype.md) CSS follows.

## Caveats

- Screenshots are Siemens'/vendors' copyrighted material — reference only,
  not redistributed outside this study project.
- OCR/alt text from Scribd thumbnails was considered as a fallback but
  the direct crawl proved sufficient.