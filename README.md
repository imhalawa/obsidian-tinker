# Tinker

Run the code blocks in your notes. Tinker is a desktop-only Obsidian plugin for practising a language: write a note, try a small program under it, come back weeks later and see what it printed.

- Your note stays plain Markdown. Output is stored beside the plugin, never in the note.
- Code runs only when you press Run, on your own machine. It never runs on open, load or sync.
- A terminal opens under the block with live output, typed input, and a Stop button that kills the whole process tree.
- A language is one entry in settings: a name, a command such as `java {file}`, and an optional language server. Java, Python and Go are included.

Status: pre-release. Design in [docs/design.md](docs/design.md), research in [docs/research.md](docs/research.md), choices in [docs/decisions.md](docs/decisions.md), progress in [docs/progress.md](docs/progress.md).

## Install a pre-release by hand

1. Download `main.js`, `manifest.json` and `styles.css` from the latest pre-release on the Releases page.
2. In your vault, create the folder `.obsidian/plugins/tinker/` and put the three files in it.
3. In Obsidian, open Settings, Community plugins, turn on community plugins, and enable Tinker.
4. Open a note with a fenced block such as ` ```java ` and press Run under it.

On Windows the folder is `<vault>\.obsidian\plugins\tinker\`. Use `python` instead of `python3` in the language command there. The Windows unit and language tests run in CI on main. macOS is not tested yet.

## Requirements

Put the tools for the languages you use on your PATH. Tinker is tested on these minimum versions and on newer ones.

| Language | Minimum | Notes                                                                                                   |
| -------- | ------- | ------------------------------------------------------------------------------------------------------- |
| Java     | 25      | A JDK. 25 is needed for a file with no class around its code. Older JDKs (11 and up) run classic files. |
| Python   | 3.10    | On Windows the command is `python`, on macOS and Linux `python3`.                                       |
| Go       | 1.24    | Runs a single file with `go run`.                                                                       |

Obsidian 1.13.1 or newer, on desktop.

Suggested keys (set them in Obsidian's hotkeys): `Mod+Enter` run block, `Mod+.` stop block.

## Limits

Tinker talks to your program through pipes, not a real terminal. So:

- Full-screen programs such as `vim` or `top` do not work.
- A program may hold back its output when it is not on a terminal. Python is started unbuffered, and Java and Go show a prompt at once. Other languages differ: C and C++ usually buffer a pipe until it is full or the program ends, so flush after a prompt: `fflush(stdout)` in C, `std::cout << std::flush` in C++. Rust, Ruby and Perl have their own flush calls. Flush after a prompt in your program.

## Develop

```bash
npm ci
npm run check   # types, lint, format, unit tests
npm run build
```

Rules for contributors are in `.claude/rules/`. The Obsidian API rule has no exceptions.

## License

MIT
