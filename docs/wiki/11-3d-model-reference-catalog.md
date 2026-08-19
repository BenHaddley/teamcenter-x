# 3D model reference catalog

Reference portfolio: [Ben Haddley on Thangs](https://thangs.com/designer/Ben%20Haddley)

These records are external references for the product and visualization
workspaces. No model binary is stored in this repository yet. The public pages
show a Download action but did not display an explicit reuse license during
review. Add STL/3MF files only after confirming the applicable license or
ownership.

| Candidate | Suggested PLM use | Source | Import status |
|---|---|---|---|
| Pinzgauer Cup Holder | Multi-component assembly, mounting requirements and materials | [Thangs model](https://thangs.com/designer/Ben%20Haddley/3d-model/Pinzgauer%20Cup%20Holder%20-1433034) | Metadata only |
| Arch Rail to NVG Arm Adapter Mount | Part revision, fitment checks and where-used | [Thangs model](https://thangs.com/designer/Ben%20Haddley/3d-model/Arch%20Rail%20to%20NVG%20Arm%20Adapter%20Mount-1538192) | Metadata only |
| Square Military Canteen | Product revision, verification and work-in-progress lifecycle | [Thangs model](https://thangs.com/designer/Ben%20Haddley/3d-model/Square%20Military%20Canteen%20Based%20on%20Canteen%20-1004512) | Metadata only |
| Australian MRE Spoon | Simple part, attachment and visualization smoke test | [Thangs model](https://thangs.com/designer/Ben%20Haddley/3d-model/Australian%20MRE%20Spoon.stl-1015665) | Metadata only |
| Water-Resistant Military Cigarette Box | Multi-body product and environmental requirements | [Thangs model](https://thangs.com/designer/Ben%20Haddley/3d-model/Water-Resistant%20Military%20Cigarette%20Box-1004510) | Metadata only |

## Proposed import mapping

1. Create an Item with an `A` working revision.
2. Store the original STL/3MF as a versioned Dataset named reference.
3. Preserve the source URL, attribution and license text as metadata.
4. Generate a browser-viewable glTF/GLB derivative without replacing the original.
5. Record dimensions, material, print settings and safety notes as properties or linked requirements.
6. Create assembly BOM lines only when the package contains meaningful separate components.

The Pinzgauer Cup Holder is the strongest first assembly candidate because its
published description identifies a mounting plate, rings and hardware. The
adapter and spoon are useful small files for validating upload, conversion,
preview and revision workflows.
