# Decisions

Made for the owner, who is away. Each is the simplest option that works. Format: what, why.

- **D1 Name and repo.** Plugin "Tinker", id `tinker`, repo `imhalawa/obsidian-tinker` (private, follows `obsidian-roamer`). No existing community plugin has this id or name (searched community-plugins.json).
- **D2 No Jira (superseded by D17).** The owner said to skip Atlassian for now. Epics and stories are Markdown files in `docs/plan/` in the repo. Wherever the brief says Jira, read those files. Status lives in each file's header (`todo`, `doing`, `done`).
- **D3 Modular by feature.** One folder per feature in `src/features/`, each with its own tests; features talk through small typed interfaces, not each other's internals. "Module" means a folder, not a package. Owner requirement.
- **D4 Extensive tests.** Owner requirement. Unit tests for every pure module, process tests with real child processes, e2e in real Obsidian for every flow, mutation testing as in Roamer. No test is skipped or weakened.
- **D5 Start fresh, no fork.** See research.md: no maintained plugin covers phase 1; lotus is clean but far larger than the scope and lets notes steer execution.
- **D6 Pipes, not node-pty.** node-pty is a native addon and cannot ship through the plugin installer. Typed input is echoed by Tinker.
- **D7 Own thin LSP client.** `@codemirror/lsp-client` binds one view to one whole file; a block is part of a note. Public CM extensions render the results.
- **D8 Own fence parser.** Obsidian's syntax tree node names are not documented, so Tinker reads the document text.
- **D9 Saved output lives in plugin data**, keyed by note path and block number plus a code hash. Never in the note.
- **D10 Blocks stand alone.** No shared code between blocks.
- **D11 Commands are not shell strings.** A language entry's command is split into arguments and started without a shell. `{file}` is replaced by the temp file path. Only the first word of the fence selects the language.
- **D12 Live preview risk.** Whether a block widget works in source and live preview is confirmed in e2e. If it does not, the Run bar moves to a side view; no workaround.
- **D13 jdtls needs Java 25 to run.** The Java language server entry documents this; the run command for Java works with any JDK that supports source launch (11+). Compact source files need Java 25.
- **D14 Windows is untested here.** Tree kill uses `taskkill /T /F` on Windows and a process group elsewhere. Only the Linux path is tested in this environment.
- **D15 Hotkeys.** Tinker registers commands without default keys (Obsidian guidance); suggested keys are in the README.
- **D16 Commits.** Conventional Commits, no Claude attribution (brief), even though the harness suggests attribution lines.
- **D17 Jira is the tracker.** The owner later asked for Atlassian again. Jira project TNKR (Obsidian Tinker, imhalawa.atlassian.net) holds 3 epics (TNKR-1 to TNKR-3) and the stories TNKR-4 to TNKR-28, named like the plan ids (E0-1, E1-3 and so on). Each story links to its `docs/plan/` file for acceptance criteria and tests. From now on Jira status is the truth; the plan files keep the detail. PRs are linked from stories.
- **D18 Output surface is plain DOM, not xterm.** Simpler, no extra dependency, accessible. Typed input is echoed by Tinker.
- **D19 No settings deep link.** The public API cannot open the settings tab, so messages say "Settings, Tinker". No status bar running count.
- **D20 minAppVersion 1.13.0.** Needed by `setDestructive` and the declarative settings API.
- **D21 Closing a note stops its programs** via `layout-change` and a check of open paths.
- **D22 e2e only runs in GitHub Actions.** Obsidian cannot be downloaded in the build sandbox.
