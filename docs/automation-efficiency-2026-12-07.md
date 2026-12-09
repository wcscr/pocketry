# Local MCP Automation Live Evaluation & Efficiency Report (2026-12-07)

Measured over live JSON-RPC 2.0 stdio pipes (`node dist/automation/cli.js --library <dir> mcp`) under Node.js `v26.14.0`, extending the [2026-12-02 scripted baseline](automation-efficiency-2026-12-02.md) with:
1. Exact wire-byte progression through `v1.33.4` (PR #287 Phase 6A–6C + PR #289 Option 1B consolidation) and the Phase 7 ergonomics patch.
2. Five isolated **live LLM agent sessions** executing realistic maker bin-design prompts end-to-end against the built `v1.33.4` MCP server without Pocketry source access.

Exact UTF-8 JSON-RPC line bytes, tool-call counts, errors, and server wall-clock timings are recorded directly from stdout/stdin. Estimated token counts (`UTF-8 bytes / 4`) are approximations; exact wire bytes are authoritative.

## Catalog Baseline Progression (`tools/list` Wire Bytes)

| Version / Milestone | Tools | Edit Types | `tools/list` Bytes | Single-Tool Handshake + `ryobi-cutter` Total | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `v1.21.0` (`30430af6`) | 15 | 4 | 16,610 B | 88,532 B | Pre-Phase-1 baseline (inline SVG + `detail: "geometry"`). |
| Phase 4A (`v1.27.0`) | 18 | 11 | 49,016 B | 61,561 B | Added `stage_edits`, `layout-svg`, SVG/finger edits. |
| `v1.33.4` (`33e38df9`) | 17 | 17 | **42,349 B** | **55,511 B** | PR #287 Phase 6A–6C + PR #289 Option 1B (`previewToken`, CLI-only `stage_edits`). |
| Phase 7 ergonomics (`automation-phase7-ergonomics`) | 17 | 17 | **43,602 B** *(43,557 B array)* | **57,008 B** | Adds `apply_edits(includeLayout)`, `update_pocket` `name`/`mirrored`, finger/material schema clarifications, and world-space `boundsMm` / `labelTabSurfaces` / `snapLabels` in layout reads while staying under the `<= 44,000 B` guard. |

## Live LLM MCP Sessions (`v1.33.4`, 5 Scenarios, 86 Calls)

Fixtures use outlines extracted from `samples/ryobi-cutter/ryobi-cutter.pocketry.json` (260 vertices) and `samples/wiha-drivers/wiha-drivers.pocketry.json` (29 + 94 vertices). Handshake overhead (`44,197 B` on `v1.33.4`) is incurred once per MCP session.

| Scenario | Skill Loaded | Tool Calls | Errors | Commits (`previewToken`) | Full SVG/Project Dumps | Client Req Bytes | Server Res Bytes | Workflow Bytes | Total Session Bytes | Est. Workflow Tokens (`B/4`) | Server Wall Time |
| --- | :---: | ---: | ---: | :---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **A · Single SVG (`ryobi-cutter`)** | No | 7 | 0 | 0 (`import_project`) | 0 | 1,709 B | 10,407 B | **12,116 B** | **56,313 B** | ~3,029 | 337 ms |
| **B-Raw · Two Wiha Drivers + Magnets + Labels + Bambu 3MF** | No | 22 | 2 | 2 (`2/2`) | 0 | 9,182 B | 40,212 B | **49,394 B** | **93,591 B** | ~12,348 | 2,205 ms |
| **B-Skill · Same Wiha Drivers Prompt** | Yes | 21 | 4* | 2 (`2/2`) | 0 | 9,790 B | 37,407 B | **47,197 B** | **91,394 B** | ~11,799 | 8,664 ms** |
| **C · 3×1 Hollow M3 Tray + Tabs + Symbols + Multicolor 3MF** | Yes | 18 | 0 | 3 (`3/3`) | 0 | 8,184 B | 30,156 B | **38,340 B** | **82,537 B** | ~9,585 | 1,464 ms |
| **D · 140×90 mm Exact-mm Basic Pockets + Copy & Edit** | Yes | 18 | 1 | 3 (`3/3`) | 0 | 7,303 B | 33,479 B | **40,782 B** | **84,979 B** | ~10,195 | 483 ms |

*\*B-Skill errors:* 2 intentional geometry/orientation probes (`7×1` fit check, `lengthMm: 100` axis probe), 1 missing `requestId`/`expectedBase` on initial `create_project`, and 1 `bottomFilletMm` rejected on `flat-ended-scoop`.

*\*\*B-Skill wall time:* B-Skill applied rounded traced-pocket fillets (`cornerRoundMm: 1`, `topFilletMm: 1`, `bottomFilletMm: 2.8`), producing a `4.08 MB` Bambu 3MF vs. B-Raw's unfilleted `765 KB` 3MF.

## Key Empirical Findings & Resulting Fixes

1. **`previewToken` and compact handoffs worked reliably:** All `10/10` live `commit_project` calls passed `previewToken` cleanly with zero mismatch retries, and `0/86` calls dumped raw polygon vertices.
2. **Eliminated forced intermediate commits (`apply_edits(includeLayout: true)`):** All 4 multi-edit runs (`B-Raw`, `B-Skill`, `C`, `D`) had to publish a throwaway intermediate revision and call `read_project(detail: "layout")` solely to see where `arrange_layout` or compartments landed. `apply_edits` now accepts `includeLayout: true` to return the post-edit layout directly without altering `previewToken`.
3. **Closed layout-geometry blind spots:** `read_project(detail: "layout")` preserves physical `baseHeightMm` (`7 mm` on standard `1u+` bins) while separately exposing `defaultPocketFloorMm` (`2 mm` on flat/peg bottoms vs `7 mm` on Gridfinity feet), conservative placed world-space pocket `boundsMm` (including clearance and top fillet) and `mirrored` flags, computed `labelTabSurfaces` (`writableBoundsMm` — `null` when covered by the stacking lip — plus `topZMm`), and active `snapLabels` metadata.
4. **Eliminated undocumented axis/fillet probe retries:** Clarified `lengthMm` (tip-to-tip), `rotationDeg` (`0` = X, `90` = Y), flat-bottom-only `bottomFilletMm`, and hollow-bin `colorPocketFloors` behavior in the MCP schema and docs, and added `name` and `mirrored` to `update_pocket`.
5. **Prepared multimodal MCP image transport:** Added validated, bounded `withMcpImages` / `extractMcpImages` (valid base64 PNG/JPEG, `<= 512 KiB` per image and `<= 1 MiB` total per reply) support to `server/automation/stdio.ts` so upcoming AI-assisted tracing tools can emit MCP `image` content blocks without polluting `structuredContent` or CLI stdout.
