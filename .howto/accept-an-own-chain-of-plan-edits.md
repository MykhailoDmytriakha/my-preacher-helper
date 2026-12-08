when: version question about my own move · «моё или сохранённое» о собственном переносе · вопрос о версии на свою же правку · subpoint move asked without divergence · own chain asked · observedRevision older than floor · outlineSubpointSeen · ownRun · перенос подпункта сразу за своей правкой · sub-points renumbered from zero after undo · подпункты перенумерованы с нуля

# Accept a device's own chain of plan edits

A signed sub-point move names the revision the hand saw (`observedRevision`). A gesture made after the device's own earlier command, but before the server answered it, can only name the revision from before that command. On delivery the server then asked the person about their own move (an unsigned change of composition raises the floor in `frontend/app/data-engine/outlineSubpointOrder.server.ts`), or placed the move itself and numbered the sub-points of both points anew from zero.

## How

- The device's queue cures it at the moment it prepares the queued command on the answer to the command before it (`initializeCommit` in `frontend/app/data-engine/atomicCommits.ts`). It notes `outlineSubpointSeen = <the answer's revision>` when both hold:
  1. every revision since the one the gesture named is this device's own writing — `ownRun` (`ownRunAfter`): the answer's head names the predecessor's own operation, and each earlier own answer is the revision right before it;
  2. the answer shows every sub-point where the gesture found it (`showsOutlineSubpoints` — the rule a gesture made after the answer already uses).
- `frontend/app/data-engine/commits.ts` puts that revision into the command's moves when it builds the command. The record's authored stamps are never rewritten: the queue recognises the same commit by them, and a rewritten stamp left the command `queued` for good.
- `ownRun` is kept on every prepared record, because an answered command leaves the queue before the one after next is prepared.
- A write of another device anywhere in the run names nothing, and the server compares as before — also when that device carried a sub-point away and back: the sub-points stand as the hand saw them, but the chain is not the person's own, and a later action of the other device must not lose to an older gesture.
- Another signed gesture that has to survive an own unanswered command can read `record.ownRun` the same way; do not build a second chain record.

## Check

`frontend/app/data-engine/__tests__/scenarios/ownSubpointMoveChain.test.ts` runs the chains on the full path: device queue, `processCommand`, the stored placement record. `frontend/app/data-engine/__tests__/outlineSubpointOwnRun.test.ts` holds the edges a chain cannot reach. The engine harness `frontend/test-utils/membershipEngineHarness.ts` answers with the planner alone and does not show this defect at all.

## Why

- 2026-12-07: the structure page and «Редактор структуры» asked «моё или сохранённое» about the person's own move made within a second of their own reorder, or without a network; «Отменить» pressed before the answer left the sub-points numbered from zero. A first attempt named the answer on matching sub-points alone — and an older gesture then beat the other device's later move-and-return.
