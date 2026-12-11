# Pocketry assistant skills

Instructions that teach Claude, Gemini and ChatGPT to walk people through tool
shadow boxes and compartment bins in Pocketry. They expand the
[published assistant guide](../../client/public/ai-guide.txt) with the
settings, defaults and design practice behind the
[sample library](../../samples/README.md) (17 editable projects across 15
example pages, including derived variants; photos document the pictured prints —
Wiha photos show Rev 1, and Rev 2 loaded stacking clearance remains physically
unverified).

Written against Pocketry 1.38.0. Bold control names were checked against the
app's labels. App facts come from the source and docs; anything marked *Rec.*
is a starting point from good practice and the sample library, not an app
default. The samples mostly use 0 to 0.5 mm of fit allowance per side (Trace
Margin plus Extra pocket clearance; the Wiha driver bins use 1.25 to 1.5 mm)
and 22 to 35 mm wide finger access, often one slot shared across a row of tools.

## Files

| Path | What it is |
| --- | --- |
| `core/pocketry-photo-tracing-guide.md` | Standalone source of truth for photo calibration, tracing (`inspect_photo`, `trace_photo`), and autonomous contour editing (`edit_trace_outline`). |
| `core/pocketry-bin-design-guide.md` | Full bin-design & end-to-end reference: workflow, controls, defaults, recommendations, local CLI/MCP, and troubleshooting. Edit `core/` first. |
| `claude/pocketry-photo-tracer/` | Standalone Claude skill for photo-to-SVG tracing and contour cleanup (`SKILL.md` + `references/pocketry-photo-tracing-guide.md`). |
| `claude/pocketry-bin-designer/` | Claude skill for bin design and end-to-end photo-to-bin workflows (`SKILL.md` + `references/pocketry-bin-design-guide.md`). Can be invoked alone (from SVGs/basic pockets/compartments) or paired with `pocketry-photo-tracer`. |
| `chatgpt/gpt-instructions.md` | Custom GPT instructions (8,000-character limit). |
| `chatgpt/gpt-config.md` | GPT name, description, conversation starters, knowledge and capabilities. |
| `gemini/gem-instructions.md` | Gem instructions (Persona / Context / Task / Format). |
| `review-2026-11-26.md` | Historical record: adversarial review of these files against the samples. |

For GPT-assisted tracing, use **GPT-6.2 Sol or GPT-6.2 Astra** when available.
For Claude, Opus 5.5 is a starting choice from the 16-target comparison.
Sonnet 5.5 finished faster. Fable 5.2 documented its checks most thoroughly.
All three initially made a separate island between the snips handles. On the
snips-only retry with the open-gap rule, all three produced one outer contour.
Opus and Fable followed the gap to the spring. Physical fit remains unverified.

## Install

Install either Claude skill independently or both together (so tracing and bin design can be invoked separately or chained end-to-end):
- **Tracing only:** zip `claude/pocketry-photo-tracer/` (or copy it into `.claude/skills/pocketry-photo-tracer/`).
- **Bin design / full workflow:** zip `claude/pocketry-bin-designer/` (or copy it into `.claude/skills/pocketry-bin-designer/`).

- **Claude:** zip the `claude/pocketry-bin-designer/` folder (the folder itself
  at the top of the archive) and upload it under Settings → Capabilities →
  Skills, or copy the folder into `~/.claude/skills/` or a project's
  `.claude/skills/`.
- **ChatGPT:** create a GPT with the settings in `chatgpt/gpt-config.md`, paste
  `chatgpt/gpt-instructions.md` as its instructions, and upload both core guides
  as knowledge.
- **Gemini:** create a Gem, paste `gemini/gem-instructions.md`, and upload the
  core guide as its knowledge file.

## Keeping them current

When app behavior changes, update the core guide first, copy it to
`claude/pocketry-bin-designer/references/`, then check that `SKILL.md`, the GPT
instructions and the Gem instructions still agree. Keep the GPT instructions
under 8,000 characters. The Gem instructions are the GPT text with Persona,
Context and Format headings added.
