# Decisions

Made for the owner, who is away. Each is the simplest option that works. Format: what, why.

- **D1 Name and repo.** Plugin "Tinker", id `tinker`, repo `imhalawa/obsidian-tinker` (open source, MIT). No existing community plugin has this id or name (searched community-plugins.json).
- **D2 Jira tracks the work.** Epics and stories live only in Jira, not in the repo.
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
- **D16 Commits.** Conventional Commits. The subject ends with the Jira key, such as `(TNKR-6)`. No attribution lines.
- **D17 Jira is the tracker.** The owner later asked for Atlassian again. Jira project TNKR (Obsidian Tinker, imhalawa.atlassian.net) holds the epics and stories, each with its outcome, acceptance criteria and tests. One pull request per story. A story is Done only when its pull request is merged.
- **D18 Output surface is plain DOM, not xterm.** Simpler, no extra dependency, accessible. Typed input is echoed by Tinker.
- **D19 No settings deep link.** The public API cannot open the settings tab, so messages say "Settings, Tinker". No status bar running count.
- **D20 minAppVersion 1.13.1.** The declarative settings API is 1.13.0 and the page `displayValue` is 1.13.1. Page `id` (1.14.0) is not used.
- **D21 Closing a note stops its programs** via `layout-change` and a check of open paths.
- **D22 e2e only runs in GitHub Actions.** Obsidian cannot be downloaded in the build sandbox.
- **D23 The official sample plugin is the base.** The build setup follows `obsidianmd/obsidian-sample-plugin`: esbuild with the same externals, `tsconfig`, `manifest.json`, `versions.json` and `version-bump.mjs` with the `version` script. Differences, each on purpose: stricter lint (forbidden API rules, no disable comments, regex only in one file); Vitest with coverage thresholds; a Node 22 and 24 matrix, because the tooling needs Node 22.12 or newer; one folder per feature; a second esbuild context for the stylesheet; `isDesktopOnly` true; `minAppVersion` 1.13.1; target ES2022.
- **D24 The pull request description is tidied by a workflow.** The tool that opens pull requests appends a footer, and the owner does not want it. A workflow cuts that footer when a pull request is opened or edited. Read each description back after creating it.
- **D25 Few regular expressions.** Plain string code is preferred. Each needed pattern has a name and lives in `src/text/patterns.ts`, the only file in `src` where lint allows one.
- **D26 Small pull requests.** One story per pull request, well under 15 files. A big story is split into several pull requests that all carry its key. A cold reviewer reads the diff before each pull request is opened.
- **D27 Committed junk stays in history.** A merged pull request once committed `node_modules` and coverage output. They were removed in a later pull request and CI now fails on tracked files that are ignored or over 1 MB. Main was not rewritten a second time.
- **D28 Icon-only buttons.** The Run bar uses small icons with an accessible name, a tooltip and keyboard access. This replaces the old text-label rule. The status words are short: empty before the first run, only the time after a success, "Failed · exit 1" after a failure.
- **D29 Reading view has line numbers through a cell Tinker draws.** For a block Tinker can run, the post-processor replaces Obsidian's code box with one box that holds the code (one element per line, numbers drawn by a CSS counter so copying never includes them), the run bar and the output. Colours come from Prism, which Obsidian hands out through `loadPrism`, mapped to Obsidian's `--code-*` variables. Blocks in other languages keep Obsidian's own rendering. If the cell cannot be drawn, Obsidian's block stays and the bar goes under it. A language without a Prism grammar shows plain numbered code. Editing view numbers are unchanged. This was a coordinator decision, not a request from Mohamed. Costs: Obsidian's copy button is replaced by Tinker's; additions other plugins make to the code block are lost; only languages with a Prism grammar are coloured; Obsidian's `pre` element is removed for runnable blocks. Printing: in print media the copy button is hidden and long lines wrap, so no code is cut. Obsidian renders the export in a window the e2e rig cannot see, so the export itself was not observed; where it gives no section info the post-processor leaves Obsidian's block as it is. Story TNKR-33.
- **D30 Output colours are ANSI colours mapped to Obsidian's theme variables.** Sixteen colours, 256 and truecolour, bold, dim, italic, underline and inverse. The colours at the start of kept lines are remembered when old lines are cut.
- **D31 Output order is a known limit for plain runs.** Stdout and stderr are separate pipes, so a stderr line can appear above earlier stdout. Sessions can fix this by sending both streams in order.
