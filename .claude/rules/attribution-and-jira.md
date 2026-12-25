# Attribution and Jira keys

## No Claude attribution

- No `Co-Authored-By` or session trailer in commits.
- No "Generated with" line or session link in pull request descriptions.
- The author and committer are never Claude.
- Claude Code settings in this repo keep attribution empty. Do not turn it on.
- Keep the hidden platform comment and the "Requested by" line the project tool puts at the top of a PR body.

## Jira keys

- Jira project: TNKR. Every task is a story in it.
- Branch names carry the story key: `feat/TNKR-12-run-bar`.
- Commit subjects carry it after the type: `feat(e2e): TNKR-5 drive real Obsidian`.
- Pull request titles carry every story key the PR touches.
- The plan files in the docs folder name each story id (for example E1-7); Jira holds the key.

## Pull requests

- Use the repo's pull request template. Keep it short: the key, then plain Added, Changed or Fixed bullets. Leave empty headings out.
