# E2 Write code comfortably (phase 2)

Design: docs/design.md, flow 8.

## E2-1 Language server client

Status: todo
User outcome: none visible. A server process talks JSON-RPC over stdio.
Acceptance: framing, requests, notifications, server requests answered, shutdown kills the tree.
Tests: framing table; a fake server script.

## E2-2 Block as a file: position mapping

Status: todo
Acceptance: note position to server position and back, with fence indent removed.
Tests: table incl. lists, tabs, last line.

## E2-3 Server manager

Status: todo
Acceptance: starts on first need, one server per language, stops when idle and on unload; missing server reported once.
Tests: fake server; lifecycle.

## E2-4 Inline errors

Status: todo
Acceptance: diagnostics mapped into the note as lint marks.

## E2-5 Completion and auto import

Status: todo
Acceptance: popup list; additional edits (imports) map to the note.

## E2-6 Hover docs and signature help

Status: todo

## E2-7 Brackets and indent

Status: todo
Acceptance: closing brackets and Enter indentation only inside runnable blocks.

## E2-8 Flows and screenshots

Status: todo
Acceptance: e2e with jdtls, pyright and gopls where installed; screenshots.
