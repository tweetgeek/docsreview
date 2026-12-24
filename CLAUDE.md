<!-- tg:begin -->
## Delivery workflow (tg plugin)

This project uses the `tg` plugin (marketplace `tweetgeek`, repo `tweetgeek/ai-engineering`). Project data
(gate commands, mutation testing, Kaneo ids, languages, QA, review rules) lives in `.tg/config.yaml`; edit it with
`/tg:setup update`, not by hand.

- Plan an idea into Kaneo (Epic + items): `/tg:plan "<idea>"`. Start or continue a task:
  `/tg:supervise <IDENTIFIER>-<n>`. Remarks after your review or tests: `/tg:rework <IDENTIFIER>-<n> <remarks>`.
  Accept and close: `/tg:done <IDENTIFIER>-<n>` (archive, one CI run, merge, Kaneo Done, cleanup).
- Flow: Kaneo task → exploration → grilling → OpenSpec spec → owner approval (`Approved by owner:` in design.md)
  → draft PR → failing tests (TDD) + mutation baseline → test review (`tg/test-review`) → implementation → full gate
  + mutation (`tg/local-gate`) → code review (`tg/code-review`) → QA (`tg/qa`) → hand-off report → owner review
  (→ `/tg:rework`) → `/tg:done`. CI is expensive: local gates first; with `ci.runner: github` the PR stays a draft
  and CI runs once, in `/tg:done`, right before the merge.
- Gates (from `.tg/config.yaml`): fast `npm run typecheck`, `npx vitest run {files}`; full `npm run typecheck && npm test && npm run test:e2e`; mutation
  StrykerJS min 80% on changed files.
- Never weaken a gate: files in `protected_paths` change only with the owner's approval.
<!-- tg:end -->
