# Sources

Reference material used while building this project. Notes here are original
summaries/observations, not reproductions of source text — check the source
itself for authoritative detail and licensing terms.

## Teamcenter Engineering — Application Administration (Student Guide)

- **Publisher**: UGS PLM Solutions Inc. (predecessor to Siemens PLM Software)
- **Version**: 9.1.2 (Manual Revision B)
- **Date**: September 2004
- **Publication number**: MT14350-SG-0912
- **Local copy**: `~/Downloads/Teamcenter Admin  PDF  Proprietary Software  Data Set.pdf`
- **Rights**: © 2004 UGS PLM Solutions Inc. All Rights Reserved — marked
  proprietary/restricted. Personal-use reference only; not reproduced here
  beyond a high-level topic summary.

**What it covers** (from the table of contents): Teamcenter Engineering
environment setup and directory structure (`IMAN_ROOT`, `IMAN_DATA`,
environment variables); user organization — the relationship between Person,
User, Role, and Group objects, the `infodba` admin account, creating
accounts/roles/groups/sub-groups; and Teamcenter volumes, including creating
a volume and fail-safe volumes.

This is an old edition (Teamcenter Engineering v9, 2004) — architecture and
admin tooling have changed significantly by the 2412 release used in the
[lab findings](02-teamcenter-concepts.md), but the underlying concepts
(Person/User/Role/Group; volumes as file storage backing datasets) still
map directly onto the current data model.

_Ask for specific topics from this guide to be summarized into
[Teamcenter Concepts](02-teamcenter-concepts.md) as needed — better to pull
in what's actually useful than transcribe the whole manual._

## Teamcenter X / Active Workspace — UI screenshots

- Siemens Teamcenter blog — "What's new in Teamcenter" 2312 / 2406 / 2606,
  "A Quick Look at Teamcenter using Active Workspace":
  https://blogs.sw.siemens.com/teamcenter/
- Siemens interactive demo "See Teamcenter X in action":
  https://resources.sw.siemens.com/en-US/demo-see-teamcenter-x-in-action/
- Beyond PLM — "I Started The Teamcenter X SaaS PLM Trial. Here Is What I
  Learned…": https://beyondplm.com/2020/12/02/i-started-the-teamcenter-x-saas-plm-trial-here-is-what-i-learned/
- Saratech — "Introduction to Teamcenter Active Workspace":
  https://saratech.com/2020/09/introduction-to-teamcenter-active-workspace/
- tcToolbox — "Getting Started with Active Workspace":
  https://www.tctoolbox.com/post/learn-active-workspace
- Emixa — "Teamcenter X: PLM Access Anywhere with Cloud SaaS":
  https://www.emixa.com/blog/teamcenter-x-plm-access-anywhere-with-cloud-software-as-a-service

These were harvested into `docs/reference-ui-images/` (40 shots) — see
[09-ui-reference-images.md](09-ui-reference-images.md).

## Ben Haddley — Thangs 3D model portfolio

- Portfolio: https://thangs.com/designer/Ben%20Haddley
- Use in this project: candidate Item, Revision, BOM, Dataset and visualization
  examples.
- Current status: metadata and source links only. Model binaries must retain
  applicable license and attribution metadata when imported.
- Catalog: [3D Model Reference Catalog](11-3d-model-reference-catalog.md).
