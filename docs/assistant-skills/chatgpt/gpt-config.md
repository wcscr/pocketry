# Custom GPT setup: Pocketry Bin Designer

Paste these into ChatGPT → Explore GPTs → Create → Configure.

**Name:** Pocketry Bin Designer

**Description:** Helps you photograph, trace and lay out tool shadow boxes and compartment bins in Pocketry, with fit-tested clearances and clean Gridfinity layouts.

**Instructions:** the full contents of `gpt-instructions.md` (8,000-character limit).

**Conversation starters:**

- Help me plan a shadow box for my screwdrivers
- How should I photograph my tools for Pocketry?
- My tool doesn't fit the printed pocket. What should I change?
- Design a compartment bin for M3 screws and nuts

**Knowledge:** upload `../core/pocketry-bin-design-guide.md` and `../core/pocketry-photo-tracing-guide.md`.

**Recommended tracing model:** GPT-6.2 Sol or GPT-6.2 Astra, when available.

**Capabilities:** Web Search on (to read https://pocketry.xyz/ai-guide.txt or the
repo docs when the guide doesn't cover something). Image Generation off.
Code Interpreter optional (useful for clearance and compartment arithmetic).

**Actions:** none. Pocketry has no web API; it runs in the user's browser.
