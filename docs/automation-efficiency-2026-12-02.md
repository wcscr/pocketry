# Local MCP Automation Efficiency Report (2026-12-02)

Measured over live JSON-RPC 2.0 stdio pipes (`initialize` → `notifications/initialized` → `tools/list` → `tools/call` sequence) under Node.js `v26.13.1`, comparing the built **`v1.21.0`** (`30430af6`) MCP server against the built **Phase 4A** (`automation-phase4a`) MCP server (`node dist/automation/cli.js --library <dir> mcp`).

Exact UTF-8 JSON-RPC line bytes, tool call counts, retries, and wall-clock server timings are recorded directly from stdout/stdin. Estimated token counts (`UTF-8 bytes / 4`) are approximations; exact wire bytes are authoritative. All reported savings apply specifically to the measured workloads below.

## Catalog Baseline Progression (`tools/list` Response Bytes)

| Version / Commit | Tools | Edit Types | `tools/list` Bytes | Notes |
| --- | ---: | ---: | ---: | --- |
| `v1.21.0` (`30430af6`) | 15 | 4 | 16,610 B | Pre-Phase-1 baseline (inline SVG + `detail: "geometry"` only; no `initialize.instructions`). |
| `v1.23.0` (`43c6f264`) | 17 | 4 | 20,703 B | Added `list_imports`, `stage_svg_bin`, `detail: "layout"`, `fit-check-stl`, `initialize.instructions`. |
| Phase 4A (`automation-phase4a`) | 18 | 11 | 49,016 B | Self-contained inline JSON Schemas (zero `$ref`) covering `stage_edits`, `layout-svg`, `set_bin_spec`, `add_svg_pocket`, `update_pocket`, `remove_pocket`, and finger-access edits (`add`/`update`/`remove`). Advertised-vs-runtime Zod agreement verified across the tested cases in `server/automation/stdio.test.ts`. |

## End-to-End Workflow Comparison (Live MCP Stdio Sessions)

Test fixtures are derived directly from shipped sample outlines:
- Single-tool traced outline: `samples/ryobi-cutter/ryobi-cutter.pocketry.json` (`260` vertices, `4,082 B` calibrated `.svg`).
- Two-tool traced outlines: `samples/wiha-drivers/wiha-drivers.pocketry.json` (`29` + `94` = `123` vertices, `596 B` + `1,606 B` calibrated `.svg` files).

| Workflow & Server Binary | Tool Calls | Retries | Client Request Bytes (Model Output) | Server Response Bytes | Workflow Payload Bytes (excl. `init` + `tools/list`) | Est. Workflow Tokens (`B/4`) | Total Session Bytes (incl. `init` + `tools/list`) | Server Wall-Clock Time* |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **A. `v1.21.0` (`30430af6`) single-tool** (`ryobi-cutter`, 260 pts): `preview_svg_bin(inline)` → `import_project(document)` → `read_project(geometry)` → `export_revision(stl)` | 4 | 0 | 16,753 B | 54,814 B | **71,567 B** | ~17,892 | **88,532 B** | 339 ms |
| **B. Phase 4A single-tool** (`ryobi-cutter`, 260 pts): `list_imports` → `stage_svg_bin(svgRef)` → `import_project(planId)` → `read_project(layout)` → `export_revision(layout-svg)` → `export_revision(fit-check-stl)` | 6 | 0 | **1,358 B** (-91.9%) | **9,572 B** (-82.5%) | **10,930 B** (-84.7%) | **~2,733** | **61,561 B** (-30.5%) | 236 ms |
| **C. Phase 4A two-tool + resize + finger access** (`wiha-drivers`, 29 + 94 pts): `list_imports` → `create_project` → `stage_edits(set_bin_spec + 2×add_svg_pocket + 2×add_finger_access)` → `commit_project(planId)` → `read_project(layout)` → `export_revision(layout-svg)` → `export_revision(fit-check-stl)` | 7 | 0 | **2,529 B** | **12,868 B** | **15,397 B** | **~3,849** | **66,028 B** | 227 ms |

*\*Note on server timings:* Workflow A exports a full 3D bin `stl`, whereas Workflows B and C export a 2D `layout-svg` preview and a `0.6 mm` surface `fit-check-stl` (matching the recommended pre-print fit-check workflow). Those timings reflect two different export workloads rather than a same-artifact speedup.

## Key Findings and Trade-Offs

1. **Reduced workflow payload on the `ryobi-cutter` workload:** Passing `svgRef` + `planId` and inspecting `detail: "layout"` instead of echoing full polygon documents cuts `ryobi-cutter` workflow traffic from `71,567 B` to `10,930 B` (-84.7%), and client request bytes from `16,753 B` to `1,358 B` (-91.9%).
2. **Net session savings vs catalog growth:** Keeping self-contained schemas across 18 tools and 11 semantic edit types increased the one-time `initialize` + `tools/list` handshake from `16,907 B` (`v1.21.0`) to `50,573 B` (`+33.7 KB`, sent once per MCP connection). On a single-turn `ryobi-cutter` session, the workflow reduction outweighs the larger catalog by **30.5%** (`88,532 B` → `61,561 B`). For a single-turn session with a very simple low-vertex outline (e.g., ~20 points), the one-time catalog overhead exceeds the single-turn geometry savings, breaking even across multi-turn sessions or denser photo-traced outlines.
3. **Complete multi-pocket workflow on `wiha-drivers`:** Workflow C resizes a bin (`set_bin_spec`), places two calibrated traced SVG pockets with raw-byte SHA-256 digest pinning (`add_svg_pocket`), adds two finger-access cutouts (`add_finger_access`), commits once via `planId`, inspects `detail: "layout"`, and exports both `layout-svg` and Manifold `fit-check-stl` in **7 calls**, **0 retries**, and **`15,397 B`** of workflow payload (~3,849 estimated tokens).
