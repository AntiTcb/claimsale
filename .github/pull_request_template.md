<!--
Title: a conventional commit, like "fix(web): show dates in the viewer's time zone". It becomes the squash commit on `dev`.

Start with a paragraph or two, no heading, saying what changed and why.
Link the PLAN / STATE_MACHINES sections or decision IDs (D#, S#) behind it.
-->

### Screenshots

<!--
For a UI change, add before and after images of the area you changed. Take both with the same script, viewport and crop.
Attach them with the GitHub CLI (2.99 or later) instead of pushing them to a branch. From the folder holding the images:

  gh pr edit <number> -R AntiTcb/claimsale --body-file body.md --attach ./before.png --attach ./after.png

Reference each one in the body as ![Before](./before.png), and gh rewrites the links to uploads.
Delete this section if nothing visible changed.
-->

### Tests

<!--
Say which tests cover the change (TESTING.md §2).
Bug fix: link the regression test, and confirm it fails on the parent commit.
New or changed rule: list its ID. It needs a row in STATE_MACHINES §10 and a test whose name contains [RULE-ID].
No tests needed: add the `no-tests-needed` label and give the reason here.
-->

### Migrations

<!--
Say how the migration works with both the previous and the new code (expand/contract, TECH_STACK §7).
Delete this section if there's no migration.
-->

### Details

<!--
What a reviewer needs beyond the overview, like side effects or behavior that changed elsewhere.
Delete this section if there's nothing to add.
-->
