# E1 Run code (phase 1)

Design: docs/design.md, "The block, in every state" and "Flows".

## E1-1 Find runnable blocks

Status: todo
User outcome: blocks whose fence word is a known language are recognised, also inside lists and quotes.
Acceptance: returns language word, body, start and end lines, indent; ignores unknown languages, unclosed fences, and everything after the first word of the info string.
Tests: table of notes (empty, nested list, `~~~`, four backticks, tabs, CRLF, info string tricks).

## E1-2 Language map, defaults and command splitting

Status: todo
User outcome: Java, Python and Go work out of the box; a new language is one entry.
Acceptance: entry = key, command, extension, optional server command; `{file}` becomes one argument; quotes work; no shell syntax is interpreted; invalid entries are reported with a reason.
Tests: tokenizer table, validation table, defaults snapshot.

## E1-3 Run a block

Status: todo
User outcome: press Run, see live output and the exit code.
Acceptance: temp folder per run, file written with the extension, process started without a shell, stdout and stderr streamed as they arrive, exit code and duration reported, temp folder removed.
Tests: real Node child processes: prints, exits nonzero, missing command (ENOENT), unwritable temp.

## E1-4 Stop kills the whole process tree

Status: todo
User outcome: Stop always works, including endless loops and deadlocks.
Acceptance: process group kill on Linux and macOS, `taskkill /T /F` on Windows; grandchildren die; closing the note and unloading the plugin stop runs.
Tests: a script that spawns grandchildren; an endless loop; Java deadlock (when a JDK exists); unload while running.

## E1-5 Output buffer

Status: todo
User outcome: huge output cannot freeze Obsidian; lines stay whole.
Acceptance: split on newlines across chunk borders; keep the last N lines; count dropped lines; many writers interleave by line, not by byte.
Tests: chunk-split table, 1 million lines, partial last line.

## E1-6 Terminal and input line

Status: todo
User outcome: coloured live output, typed input that reaches the program, EOF.
Acceptance: xterm output view (read only), input field sends line plus newline and echoes it, Ctrl+D closes stdin, Esc or Ctrl+C stops; accessible labels.
Tests: unit tests for the input controller; e2e for focus order.

## E1-7 Run bar under the block (editing view)

Status: todo
User outcome: every runnable block has a bar that shows idle, running, waiting, finished, failed, stopped.
Acceptance: widget decoration after the closing fence; exactly one per block; survives edits; states match the mockups.
Tests: state machine table; decoration positions; e2e in source and live preview.

## E1-8 Run bar in reading view

Status: todo
User outcome: the same bar and terminal in reading view.
Acceptance: post-processor adds the bar once per block; no duplicates after re-render.
Tests: unit for section mapping; e2e.

## E1-9 Commands and keyboard

Status: todo
User outcome: run, stop, clear and focus output from the keyboard.
Acceptance: commands act on the block at the cursor; no default hotkeys; bar buttons are in tab order.
Tests: command availability table; e2e key flow.

## E1-10 Saved output

Status: todo
User outcome: come back weeks later and see what the block printed, marked as older when the code changed.
Acceptance: stored in plugin data, keyed by path and block number with code hash; rename and delete follow; caps 64 KB per block and 5 MB total.
Tests: store table (hash match, mismatch, rename, delete, caps).

## E1-11 Settings: language map editor

Status: todo
User outcome: add, edit, remove a language and test it, without reading docs.
Acceptance: rows with name, command, extension, server command; Test button runs a hello check; validation shown inline.
Tests: settings model unit tests; e2e.

## E1-12 First run and missing commands

Status: todo
User outcome: a one-time notice, and clear help when a tool is not installed.
Acceptance: notice shown once; ENOENT message names the command and opens the language map.
Tests: message table; e2e.

## E1-13 A note cannot change the command

Status: todo
User outcome: opening any note is safe.
Acceptance: info string, front matter, attributes and comments never affect command, args, folder or env.
Tests: hostile notes table; e2e with a hostile note.

## E1-14 Flows and screenshots

Status: todo
User outcome: every flow in the design works in the built plugin.
Acceptance: e2e for each flow; screenshots in light and dark compared with the design.

## E1-15 Pre-release

Status: todo
User outcome: install by hand from a GitHub pre-release.
Acceptance: workflow builds and attaches `main.js`, `manifest.json`, `styles.css` to a pre-release; README says how.
