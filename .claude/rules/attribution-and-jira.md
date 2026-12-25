# Attribution, Jira and pull requests

## No Claude attribution

- No `Co-Authored-By` or session trailer in commits.
- No "Generated with" line or session link in pull request descriptions.
- The author and committer are never Claude.
- Claude Code settings in this repo keep attribution empty. Do not turn it on.
- Keep the hidden platform comment and the "Requested by" line the project tool puts at the top of a PR body.

## Jira

- Jira project TNKR holds every epic and story. The repo holds no copy.
- Refer to a story only by its key, such as TNKR-12. No hand-made labels.
- One pull request covers exactly one story.
- Branch names carry the key: `feat/TNKR-12-run-bar`.
- Commit subjects end with the key: `feat(blocks): find fenced blocks (TNKR-6)`.
- Pull request titles look like `[TNKR-12] feat: short description` and are 75 characters or less. CI checks this.
- A story is In Progress while its pull request is open and Done only when that pull request is merged. Never mark a story Done earlier.

## Pull request body

Use the repo's template. Keep it short: the key, then plain Added, Changed or Fixed bullets. Leave empty headings out.

## Epics

Name an epic after what the person gains, in plain words. No phases, no technical terms. Describe every epic with these headings, each one or two plain sentences or a few bullets:

- Problem
- Outcome
- In scope
- Out of scope
- Done when
