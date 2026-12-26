# Workflow

Put project facts in the project file, not here.

## Writing

Use plain, short sentences in files, commits and replies. Delete every word that changes nothing.

## Test first

1. Name the behavior and the public interface that shows it.
2. Red: write one test and see it fail for the right reason.
3. Green: write only the code that passes it.
4. Repeat for the next behavior.
5. Review the diff. Refactor while the tests pass.

Never skip, weaken or delete a test to get a green build.

## Small changes and commits

- One purpose per change. Split bigger work into steps that each work alone.
- Commit each step when its check passes. Push the task branch freely. Merge only when the pull request meets the merge rules in the Copilot review rule: CI is green, Copilot's review has finished and says "Approval recommended" (or "Needs a closer look" with "No open issues"), and every conversation is resolved.
- Conventional Commits: `fix(runner): kill the whole process tree (TNKR-9)`. No Claude attribution lines.
- Commit a test with its code. Commit refactoring separately.
- Start each task on a branch from the latest default branch.
- Before you open a pull request, get a cold review: a fresh Sonnet subagent that has not seen your work runs the code-review skill at `high` on the branch's diff against the default branch. Give it the story and the diff, not your view. It lists the changed files first and checks each belongs to the story. Fix what is right, note why you skip the rest. Keep findings out of the description.
- Open a pull request per task, read your own diff against the obsidian-api rule and read the description back. Then wait for Copilot's review, handle every comment, and merge only by the Copilot review rule.

## Plan

Epics and stories live in Jira (project TNKR), not in the repo. Move a story to In Progress when you start. Move it to Done only after its pull request is merged. Each story links its part of the design.

## Sessions

- Start by reading the progress file and Jira, and by listing new Copilot comments on merged pull requests. End by updating the progress file and Jira and pushing.
- Two sessions never work on the same task or files at once.
- Stuck after three real attempts: record it in the progress file, move to the next task, come back later. Never use a workaround.

## Checks

- Install missing dependencies first.
- While working, run the narrowest check: one test file.
- Before committing, run the full check and the build once.
- Send long output to a file and read its end.

## Models

Hard rule: Opus is for thinking (design, planning, hard problems). Sonnet is the workhorse: code, tests, Jira edits and routine fixes. Never use Opus for routine work. Pass `model: "sonnet"` to every subagent that does implementation.
