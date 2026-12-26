# Copilot review

Copilot reviews every new pull request by itself, because of the owner's account setting. Its comments are part of the review.

## Merging

Merge a pull request only when all of these hold:

- Copilot has finished its review of the latest commit. Wait for it. It posts a few minutes after each push.
- You have read the review and judged it. Fix everything serious. The verdict wording does not decide the merge. Your judgement does, and an open issue that you judge minor or wrong is answered with a reason, not obeyed.
- CI is green.
- Every review conversation is answered and resolved.

If you push a fix, wait for Copilot's review of the new commits when it makes one. If Copilot never reviews, or does not review again after your fix, leave the pull request open and tell the owner. Never merge on a guess.

## Comments

- Read every comment. Handle all of them: fix it in the pull request, or reply with the reason when you disagree.
- When you fix a comment, reply in one plain line that names the commit. When you decline it, reply in one plain line that gives the reason. Then resolve the conversation.
- Comments can arrive after a merge. At the start of each session, list the comments on merged pull requests and handle the new ones in a small pull request under the same story.

## Limits

- The owner's Copilot subscription belongs to their company. Do not request a Copilot review, assign Copilot to a pull request or issue, or add a workflow, ruleset or setting that triggers it.
- Only the owner can switch automatic review on or off, in their GitHub account settings.
