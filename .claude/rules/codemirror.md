---
paths:
    - 'src/**/*editor*/**'
    - 'src/**/*editor*.ts'
    - 'src/**/block-ui/**'
    - 'src/**/editor-help/**'
---

# CodeMirror

- Use `@codemirror/*` and `@lezer/*` that Obsidian provides. They are build externals. Never bundle them.
- Register every extension with `registerEditorExtension`. Build state with `StateField` and `ViewPlugin`; keep widgets small.
- Read blocks from the document text with the plugin's own fence parser. Do not depend on syntax tree node names that Obsidian does not document.
- A widget creates only its own DOM. `ignoreEvent` returns true for widgets that hold inputs.
- Map positions with pure functions that take plain numbers, so they are unit tested without an editor.
- Never reach the `EditorView` through an Obsidian object. Use `StateField`, `ViewPlugin` or the view that CodeMirror hands to the extension.
