---
paths:
    - 'src/**/*.ts'
---

# Readability and structure

- One folder per feature under `src/features/`. A feature owns its code, its tests and its types. Features use each other only through the small interface in their `index.ts`.
- Names say what a thing is. No abbreviations.
- Small files and functions with one job each.
- Pure logic stays apart from Obsidian, CodeMirror and process code.
- All Obsidian calls go through the thin adapter folder, so an API change touches one place.
- No comments that repeat the code. Comment why, not what.
- No abstraction until two real cases need it.
- Every disposable thing (process, listener, timer, widget, language server) has an owner and is cleaned up through a `register*` helper or `onunload`.
- Avoid regular expressions. Prefer plain string code. When one is needed, give it a name and keep it in the one patterns file in `src/text/`. Lint rejects regular expressions anywhere else in `src`.
