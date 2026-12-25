---
paths:
    - 'src/**/runner/**'
    - 'src/**/language-map/**'
    - 'src/**/lsp/**'
    - 'src/**/settings/**'
---

# Processes and security

- Code runs only when the user presses Run or uses the run command. Never on open, load, sync, edit or paste.
- The language map comes from plugin settings only. A note, front matter, an info string or a block attribute never changes a command, its arguments, the folder or the environment. Only the first word of the fence selects the language.
- Start processes with an argument array and no shell. Split the command with a tokenizer in a pure function. `{file}` is replaced by one argument.
- Write each run to a fresh temporary folder under the system temp folder. Delete it after the run.
- Stop kills the whole process tree: a process group on macOS and Linux, `taskkill /T /F` on Windows. Closing the note and unloading the plugin do the same.
- Limit output kept in memory. Drop old lines, count them, never kill the program for printing too much.
- Never send code or output to the network. No telemetry. No update checks.
- Treat everything from a process or a language server as `unknown`.
- Report a missing command as a message the user can act on, with the command and where to fix it.
