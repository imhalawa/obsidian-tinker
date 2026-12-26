# Tinker (pre-release)

Run the code blocks in your notes, with a terminal under each block. Desktop only.

## Install

1. Download `main.js`, `manifest.json` and `styles.css` from this release.
2. In your vault, create the folder `.obsidian/plugins/tinker/` (on Windows `<vault>\.obsidian\plugins\tinker\`) and put the three files in it.
3. In Obsidian, open Settings, Community plugins, turn on community plugins, and enable Tinker.
4. Install the tools for your language and put them on your PATH (see Requirements).

## Requirements

| Language | Minimum | Notes                                                                                                   |
| -------- | ------- | ------------------------------------------------------------------------------------------------------- |
| Java     | 25      | A JDK. 25 is needed for a file with no class around its code. Older JDKs (11 and up) run classic files. |
| Python   | 3.10    | On Windows the command is `python`, on macOS and Linux `python3`.                                       |
| Go       | 1.24    | Runs a single file with `go run`.                                                                       |

Obsidian 1.13.1 or newer, on desktop. The language versions are tested in CI on Linux and Windows. Obsidian itself is tested on Linux only.

## What works

- Run a Java, Python or Go block, see live output, type input, stop it with Stop.
- Stop kills the whole process tree. Closing the note or turning the plugin off stops it too.
- Output is saved beside the plugin and shown again when you reopen the note.
- Add a language in settings with one entry: a key, a command such as `java {file}`, and a file extension.
- The bar shows in editing and reading view.

## What has not been tested

- Windows and macOS. Every real-Obsidian test runs on Linux. Stopping on Windows uses `taskkill` and is untested.
- On Windows use `python`, not `python3`, in the language command. Commands that are `.cmd` or `.bat` files cannot start, because Tinker never uses a shell.
- Notes written to attack the plugin are not all covered by tests yet.
- Editor help from language servers (autocomplete, errors, hover) is not built yet.
