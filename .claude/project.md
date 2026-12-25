# Project

Tinker is an open source, desktop-only Obsidian plugin. It runs the code blocks in plain Markdown notes on the user's own machine. Phase 1 runs code with a terminal under the block. Phase 2 adds editor help from language servers.

Write only facts that stay true when files move. Leave out paths, file names and script names. Look them up:

- Commands: the `scripts` in `package.json`.
- Why and how: the docs folder. Read `research.md` for facts, `design.md` for behavior, `decisions.md` for choices made, `progress.md` for what is done and next. Epics and stories are in the plan folder inside docs.
- Technology rules: the `rules` folder next to this file. Each loads when you read a file it covers.

## Checks for this project

- Run the full check before every commit. It covers types, lint, format and unit tests.
- Build before the real Obsidian tests. They load the built plugin.
- Visible changes: take screenshots in light and dark themes and compare them with the design.
- The Obsidian API rule has no exceptions. Read the obsidian-api rule before touching plugin code.
