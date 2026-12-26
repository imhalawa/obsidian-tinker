# Design

Tinker runs code blocks that live in plain Markdown notes. The user is a developer who is studying: write a note, try a small program beside it, come back weeks later to review.

## What others do (take, improve, leave)

| Idea                                                                                                                                                                                                                       | Source                                                                                       | Verdict                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Code and prose together, output right under the code                                                                                                                                                                       | Jupyter, Quarto, Org Babel ([manual](https://orgmode.org/manual/Results-of-Evaluation.html)) | **Take.** The reason to exist.                                                                                                     |
| Hidden shared state, cells run in any order, "don't run your cells out of order" ([Xie on Grus](https://yihui.org/en/2018/09/notebook-war/))                                                                               | Jupyter                                                                                      | **Leave.** Each block is its own program. No kernel, no run counter.                                                               |
| Notebook is JSON, hard to read, diff or paste ([same](https://yihui.org/en/2018/09/notebook-war/))                                                                                                                         | Jupyter                                                                                      | **Leave.** The note stays Markdown. Output is not in the note.                                                                     |
| Stored as plain code, deterministic order ([marimo](https://docs.marimo.io))                                                                                                                                               | marimo                                                                                       | **Take** the plain-text file idea. Leave reactivity: not needed with standalone blocks.                                            |
| Results written into the file as a block ([Org Babel](https://orgmode.org/manual/Results-of-Evaluation.html))                                                                                                              | Org Babel                                                                                    | **Improve.** Keep results out of the file (clean note, no diff noise), store them beside the plugin and show them again on return. |
| Persistent output is the recurring ask; reading view hides output ([#427](https://github.com/twibiral/obsidian-execute-code/issues), #414); `input()` blocks cannot rerun (#428); duplicate buttons after re-render (#455) | execute-code issues                                                                          | **Take** as requirements: saved output, works in reading view, input works on rerun, one Run bar per block.                        |
| Per-block attributes steering execution (`lotus-cwd`, `lotus-execution`) ([docs](https://github.com/tzadikimbiu/lotus/blob/master/docs/execution-groups.md))                                                               | lotus                                                                                        | **Leave.** A note must not change how code runs.                                                                                   |
| Edit in an IDE-like editor ([external-codeblock-editor](https://community.obsidian.md/plugins/external-codeblock-editor))                                                                                                  | plugin                                                                                       | **Leave.** Language servers inside the note instead (phase 2).                                                                     |

Guess: I did not sample the Obsidian forum or Reddit beyond the issue list above; the forum threads found ([Interactive Blocks](https://forum.obsidian.md/t/interactive-blocks/31276), [Evaluate Code Blocks in CLI](https://forum.obsidian.md/t/evaluate-code-blocks-in-cli/112935)) point the same way.

## Principles

1. **The note is the source of truth and stays plain Markdown.** Reject any feature that writes plugin syntax, markers or output into the note.
2. **Nothing runs unless I press Run.** Reject auto-run on open, load, sync, edit or paste.
3. **Each block is a standalone program.** Reject shared variables, run order and kernels.
4. **A note cannot change how code runs.** The language map lives in settings only. Reject block attributes that set commands, arguments, folders or environment.
5. **Everything about a run is visible and stoppable.** Reject silent background work; Stop always works and kills the whole process tree.
6. **Public Obsidian API only.** Reject a feature that needs a workaround (see decisions).

## Structure

One plugin, one folder per feature under `src/features/`, each with its own tests: `blocks` (find fenced blocks), `language-map`, `runner` (spawn, stop, process tree), `terminal` (output view with typed input), `block-ui` (Run bar widget and reading-view bar), `saved-output`, `settings`, `first-run`, `lsp` (client, position mapping), `editor-help` (completion, errors, hover, signature, brackets, indent). Pure logic is separate from Obsidian, CodeMirror and process code; all Obsidian calls go through one thin `obsidian-adapter` folder.

## The block, in every state

A block is any fenced block whose language is a key in the language map. The Run bar is a one-line strip under the closing fence. The terminal opens below it.

```
Idle (never run)                     Idle (run before, output saved)
┌ java ─────────────────────┐        ┌ java ─────────────────────┐
│ public class Hi { … }     │        │ public class Hi { … }     │
└───────────────────────────┘        └───────────────────────────┘
 [▶]  java Hi.java                [▶] [⌫]  Last run 2 days ago · 0.4 s
                                      ┌ output ───────────────────┐
                                      │ hello                     │
                                      └───────────────────────────┘
Running                              Waiting for input
 [■]  ● Running              [■]  ● Waiting for input
 ┌ output ──────────────────┐         ┌ output ──────────────────┐
 │ counting 1…              │         │ name? ▌                  │
 └──────────────────────────┘         └──────────────────────────┘
Finished ok                          Failed
 [▶] [⌫]  ✓ 0.4 s            [▶] [⌫]  ✕ Failed · exit 1 · 0.4 s
                                       ┌ output ─(red text from stderr)┐
Stopped                               │ Hi.java:3: error: ';' expected │
 [▶] [⌫]  Stopped · 5.0 s   └───────────────────────────────┘
Interrupted (Ctrl+C in a session)
 [▶] [⌫]  Interrupted · 3.2 s   (neutral like Stopped; variables kept; no error text)
Missing command                      Too much output
 [▶]  "java" was not found.        … 12,000 earlier lines dropped · showing last 5,000
 Check the command in Settings → Tinker [Save all]
 (link opens the language map)
```

- **Colors:** the 16 standard colors, 256 colors, true color, bold, dim, italic, underline and inverse are drawn. The 16 standard colors follow the theme. Cursor moves and screen clears are dropped.
- **Code blocks:** a runnable block shows its language word in the Run bar and numbers its lines (setting, on by default). The numbers are drawn by CSS, so copied code has none. In editing view the numbers sit in the block's left padding. The wrap setting (on by default) wraps long lines in editing view and in the output.
- **Output placement:** below the block, inside the note view, in a terminal at most 16 lines tall (setting), then it scrolls. Full height toggle with `Alt+Enter` on the output or the "expand" button.
- **Clear:** the clear-output icon, or command "Tinker: clear output of this block". Rerun also replaces the old output.
- **Kept after closing the note?** Yes. Output is saved in the plugin's data (not the note), keyed by note path and block number, with a hash of the code. If the code changed since, the output shows dimmed with "Output is from older code". Renaming or deleting a note moves or removes its saved output. Per block cap 64 KB; whole store cap 5 MB, oldest dropped first.
- **Waiting for input:** pipes give no real signal, so the state is a heuristic: process alive, no output for 400 ms, and the last output does not end with a newline (a prompt). Typing is always possible while running; the hint only outlines the output box in the accent colour.
- **Typed input:** you click the output and type at the end of the prompt line, like in a terminal. Tinker shows the typed text and its caret. Enter sends the line and echoes it. `Ctrl+D` closes stdin (EOF) for the rest of the run. `Ctrl+C` copies when text is selected. Otherwise, in a session block it interrupts the block, keeps the variables and shows "Interrupted" with no exit code. A plain run is stopped. `Esc` leaves the output. The caret is always at the end of the line (no arrow keys inside the line). Pasted lines are sent one by one.
- **Compile error:** shown as the program's stderr in red; state "Failed · compile error" when exit code is not 0 and no output came from the program's own stdout (guess; label may read just "exit 1").
- **Crash:** exit code and last stderr lines; if killed by a signal, "Crashed (signal SEGV)".
- **Missing JDK:** spawn error `ENOENT` becomes the message in the mockup, with the exact command and the words "Settings, Tinker".
- **Endless loop:** the timer keeps counting and Stop is available. Optional timeout per language (default off).
- **Too much output:** the terminal keeps the last 5,000 lines; the run is not killed. A line says how many were dropped. Saved output keeps the last 64 KB.
- **Blocks that share code:** no. Each block runs alone. To study, copy code into one block. This is the simplest thing that serves studying, and it removes hidden state.
- **Many blocks in a note:** the Run bar is a single line and cheap. Terminals are created when a block has output or is running, and destroyed when scrolled far away or the note closes. Several blocks can run at once; each Run bar shows its own state.
- **Reading view:** same Run bar and terminal, added by a Markdown post-processor. Editing is off, running works. Typed input works. Runnable blocks are drawn by Tinker as one box with numbered code, bar and output (see D30); other blocks keep Obsidian's rendering.
- **First run after install:** the language map already has Java, Python and Go. Pressing Run on the first block checks the command; if present it runs, if missing it shows the missing-command message. A one-time notice at the first Run: "Tinker runs the commands in Settings → Tinker on this computer. It never runs code unless you press Run." with a Run anyway button; the notice says to look in Settings, Tinker.
- **Adding a language, without reading docs:** Settings → Tinker → Languages → "Add language". A row: name (the fence word), run command (placeholder `node {file}`), file extension, optional language server command. The row has a "Test" button that runs a hello check and shows the result. Editing a row never needs code.

## Flows

1. **First run.** Install, enable. Open a note with a `java` block. Under it: `▶ Run`. Press. First-run notice, Run anyway. Terminal opens. Output appears. State Finished.
2. **Study loop (threads in Java).** Write a block with threads. Run. Many threads print at once: lines stay whole (we split on newlines, not on chunks). Output is capped, Stop works on a deadlock (process tree killed). Edit, rerun: output is replaced. Close the note. Weeks later, open: saved output and "Last run" are shown; if the code changed, dimmed.
3. **Interactive program.** Run a Scanner program. Prompt appears, state "Waiting for input". Click the output and type at the prompt, Enter. Output continues. `Ctrl+D` ends input.
4. **Keyboard only.** Command "Tinker: run block at cursor" (suggested key `Mod+Enter`, user binds it in Obsidian hotkeys; no default key is forced). "Stop block" (`Mod+.` suggested). "Rerun" is the same as run. "Focus output" moves focus into the terminal, at the prompt while the program runs; `Esc` returns to the editor at the block. The Run bar buttons are real buttons in tab order.
5. **Add a language.** Settings, Add language, fill four fields, Test, done. Back in a note, a block with that fence word shows the Run bar.
6. **Missing tool.** Run a `go` block without Go: message with the command and the words "Settings, Tinker".
7. **Hostile note.** A note contains `java` blocks with weird info strings (`java {cmd=rm}`) or front matter. Only the first word selects the language; everything else is ignored.
8. **Phase 2 editing.** Typing in a block with a language server configured: popup completion, red squiggles with messages, hover docs, signature help on `(`, auto close brackets, Enter keeps indent. Servers start on first need (not on load) and stop when idle or when the plugin is disabled.

## Accessibility

- Run bar and terminal are keyboard reachable. Visible focus ring uses `--background-modifier-border-focus`.
- Buttons are small icons. Each has an `aria-label` and a tooltip with the same words ("Run", "Run again", "Stop", "Clear output"), and stays a real button in tab order. `aria-label` on the terminal region: "Output of block N, java"; status text uses `role="status"` with `aria-live="polite"` ("Running", "2.7 s", "Waiting for input"; empty before the first run).
- The output is plain DOM with `role="log"` so a screen reader announces new lines. Colors come from Obsidian variables; error text also has a prefix word, not color alone ("error:" label in the state line).
- Contrast: only theme variables (`--text-normal`, `--text-error`, `--background-secondary`). Checked in light and dark in e2e screenshots.
- Reduced motion: no animations except a cursor blink and the pulse of the waiting dot, both off with the system setting.
- The caret shows only while the output has focus or the program seems to wait for input. "Waiting" is a guess from silence, so typing always works, even when no caret shows.

## Left out, and why

- Kernels, shared state, run counters, reactive cells: hidden state is the Jupyter complaint.
- Output written into the note: dirties notes and diffs.
- Block attributes and front matter that change how code runs: the Code Runner CVE class.
- Auto run, run on open, run all: principle 2. (A "run all blocks in note" command may come later with a confirmation.)
- Mobile, remote execution, containers, multi-file projects, frameworks, debugging, refactoring: out of scope.
- Rename, go to definition, format: possible later; not needed to study.
- Real terminal (pty): cannot ship (see research).

## Check against the API

Every element maps to the API table in docs/research.md. Redesigned because of the API: the terminal input is a separate plugin field (a pty is not possible); output is saved in plugin data (the note cannot hold it); the Run bar lives in a CM widget and a post-processor (Obsidian offers no per-block toolbar API); shortcuts are commands, not fixed keys.

## Walk-throughs

- _First-time user:_ sees `▶ Run` under the block, a notice once, output. Confusing point fixed: missing tool message names the command and the settings page.
- _Studying threads:_ can stop a deadlock, sees whole lines, gets saved output weeks later, can tell old output from current (dimmed label).
- _Keyboard only:_ run, stop, focus output, type input, escape back; no step needs a mouse.

Controls removed because no flow needs them: per-block settings menu, language dropdown on the block, output export, run-all button.

## Known limits

- Saved output is kept by note path and block number. Reordering blocks can show output under another block until it is run again; the code hash marks it as out of date.
- Saved output is stored in the plugin's data file, which a sync tool may copy. A program that prints a secret leaves it there. Clear output removes it.
