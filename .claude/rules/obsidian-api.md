---
paths:
    - 'src/**/*.ts'
    - 'src/**/*.css'
    - 'manifest.json'
---

# Obsidian API: no workarounds

The plugin must survive Obsidian upgrades. A feature that needs a workaround is a feature we don't ship.

## Allowed

- What the official `obsidian` type definitions export and docs.obsidian.md documents.
- Public CodeMirror 6 API, registered through `registerEditorExtension`. Use the CodeMirror packages Obsidian provides. Never bundle a second copy of them.
- Node.js built-in modules, because the plugin is desktop only.

## Forbidden

- Undocumented members, such as `app.commands`, `app.plugins`, `app.setting`, `app.internalPlugins`, `vault.getConfig` or `editor.cm`.
- Packages that add types for undocumented members, such as `obsidian-typings`.
- Patching or replacing Obsidian's methods or prototypes, including with `monkey-around`.
- `any`, `@ts-ignore`, `@ts-expect-error`, or a cast used to reach something the types don't expose.
- Finding, changing or depending on Obsidian's own DOM elements or class names. Only touch elements the plugin created or that the API handed to it.
- Electron internals and `remote`.
- Timers or retries that wait for Obsidian to reach some state. Use its events.
- Copying Obsidian's or another plugin's private code.

## Also

- Set `minAppVersion` to the version that introduced the newest API in use.
- Replace deprecated API as soon as the types mark it.
- Clean up everything with the `register*` helpers.

## When the public API can't do something

1. Look for a simpler design that the public API supports, such as the plugin's own view beside the note.
2. If there is none, drop the feature. Record it in the decisions file with the missing API and a link to any feature request.

Never leave an exception "for now". There is no list of allowed exceptions.

## Enforced by tools

- Lint rules in the lint folder fail the build on the forbidden items, together with `eslint-plugin-obsidianmd`. Each custom rule has a test.
- No lint-disable or ts-ignore comments. The lint script fails when one appears.
- Check every pull request's diff against this file before merging.
- A scheduled CI job runs the real Obsidian tests on the latest Obsidian and opens an issue when they fail.
- Test code may use internals to drive Obsidian, but only inside the e2e support folder, never in a file the plugin ships.
