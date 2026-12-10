# Pocketry assistant skills

Instructions that teach Claude, Gemini and ChatGPT to walk people through tool
shadow boxes and compartment bins in Pocketry. They expand the
[published assistant guide](../../client/public/ai-guide.txt) with the
settings, defaults and design practice behind the
[sample library](../../samples/README.md) (17 editable projects across 15
example pages, including derived variants; photos document the pictured prints —
Wiha photos show Rev 1, and Rev 2 loaded stacking clearance remains physically
unverified).

Written against Pocketry 1.37.0. Bold control names were checked against the
app's labels. App facts come from the source and docs; anything marked *Rec.*
is a starting point from good practice and the sample library, not an app
default. The samples mostly use 0 to 0.5 mm of fit allowance per side (Trace
Margin plus Extra pocket clearance; the Wiha driver bins use 1.25 to 1.5 mm)
and 22 to 35 mm wide finger access, often one slot shared across a row of tools.

## Files

| Path | What it is |
| --- | --- |
| `core/pocketry-bin-design-guide.md` | Single source of truth: full workflow, controls, defaults, recommendations and troubleshooting. Edit this first. |
| `claude/pocketry-bin-designer/` | Claude skill: `SKILL.md` plus `references/`, a copy of the core guide. |
| `chatgpt/gpt-instructions.md` | Custom GPT instructions, 7,991 characters (limit 8,000). |
| `chatgpt/gpt-config.md` | GPT name, description, conversation starters, knowledge and capabilities. |
| `gemini/gem-instructions.md` | Gem instructions (Persona / Context / Task / Format). |
| `review-2026-11-26.md` | Historical record: adversarial review of these files against the samples. |

## Install

- **Claude:** zip the `claude/pocketry-bin-designer/` folder (the folder itself
  at the top of the archive) and upload it under Settings → Capabilities →
  Skills, or copy the folder into `~/.claude/skills/` or a project's
  `.claude/skills/`.
- **ChatGPT:** create a GPT with the settings in `chatgpt/gpt-config.md`, paste
  `chatgpt/gpt-instructions.md` as its instructions, and upload the core guide
  as knowledge.
- **Gemini:** create a Gem, paste `gemini/gem-instructions.md`, and upload the
  core guide as its knowledge file.

## Keeping them current

When app behavior changes, update the core guide first, copy it to
`claude/pocketry-bin-designer/references/`, then check that `SKILL.md`, the GPT
instructions and the Gem instructions still agree. Keep the GPT instructions
under 8,000 characters. The Gem instructions are the GPT text with Persona,
Context and Format headings added.
