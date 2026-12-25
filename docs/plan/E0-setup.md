# E0 Setup

## E0-1 Repository, rules, lint and CI

Status: done (locally; CI waits for the GitHub repo)
User outcome: none visible; the project is safe to build on.
Acceptance: rules files exist; `npm run check` runs types, lint, format, tests; lint fails on each forbidden item and on disable comments; CI workflow and nightly Obsidian job exist.
Tests: `tests/lint/*`.
Design: docs/decisions.md D2 to D4.

## E0-2 Real Obsidian test rig

Status: todo
User outcome: none visible; every flow can be checked in real Obsidian, with screenshots in light and dark.
Acceptance: `npm run test:e2e` downloads Obsidian, opens a scratch vault with the built plugin, drives it through the debugging port (internals allowed only in `e2e/support`), takes screenshots.
Tests: a smoke spec that loads the plugin and reads its manifest id.
