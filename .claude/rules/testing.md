---
paths:
    - 'tests/**'
    - 'e2e/**'
    - '**/*.test.ts'
---

# Testing

- Test first. See one test fail for the right reason, then write the code.
- One behavior per test. Name the test after the behavior. Use `it.each` tables for input and output cases. No logic in tests.
- Write expected values by hand. Do not compute them with the code under test.
- Test pure modules with plain data. Keep adapters thin so they need few tests.
- Process tests use real child processes with small scripts (Node itself, so they run everywhere).
- Mock only the `obsidian` module boundary, in the one mock file, and the clock when needed. Keep each stub minimal.
- Real Obsidian tests (e2e) cover every flow in the design. Each takes screenshots in light and dark.
- Always cover: a program that waits for input; an endless loop and a deadlock, both stopped with Stop; many threads printing at once; very large output; a compile error; a missing command; closing the note while a program runs; turning the plugin off and on with a note open; a note that tries to change the command.
- Never skip, disable or focus a test. Lint rejects it. Never weaken a test to pass.
- While working, run the tests of the touched feature. Before each commit, run the full check. CI runs everything.
