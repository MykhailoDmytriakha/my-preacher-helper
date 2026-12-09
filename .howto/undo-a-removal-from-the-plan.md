when: undo a removed point · «Отменить» · point came back without its plan text · planText blank after removal · retireObservedPlanText · put a point back · undo «Очистить» / «Заменить» · текст плана пропал после удаления пункта · вернуть удалённый пункт · отмена удаления

# Undo a removal from the sermon's plan

Removing a point is one write that also detaches things: its thoughts stay in the section without a point, its sketches stay in the section, its old reminder becomes a sketch — and the server **retires the plan text** written under the point and its sub-points (`frontend/app/data-engine/sermonPlanText.ts`, `retireObservedPlanText`: the cells become `''` when the removal lands). A snapshot of the plan put back returns an empty heading.

## How

- Use the module, do not write a second inverse: `frontend/app/utils/outlinePointRemoval.ts`.
  - One point: `captureOutlinePointRemoval(sermon, pointId)` before the removal is written, `restoreOutlinePoint(current, removed)` to put it back.
  - The whole plan (a template in its place, a template added, the plan cleared): `captureOutlinePlanChange` / `restoreOutlinePlanChange`.
  - The capture applies the removal itself to learn where it leaves each thing, so the rules are not written twice. The restore takes back only what still lies where the removal left it; whatever the person moved, reworded, filled or deleted since stays.
- On the structure page write through the writer, not by hand: `changeOutlinePlan(plan)` runs a command that adds and removes points as one edit of the sermon as the writer holds it and returns what it took; `restoreOutlinePoint` / `restoreOutlinePlanChange` are the ways back (`frontend/app/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter.ts`). Work the new plan out inside that edit — the page's picture can be a moment old, the lock and the undo record must not be.
- Offer «Отменить» only for a removal that was written, and take the offer off the screen with the page (`page.tsx`: `removalsUnderWay`, `boardOpen`; `PlanCommands.tsx`: `alive`).

## The plan text and the order of answers

- The device learns that the words were retired from the server's answer. If that answer has already arrived, the restore writes words into the cells that are blank in its copy (`withPlanTextBack`).
- If the words still stand, the structure writer commits Undo with those words in the same durable request as the returning nodes. `captureStandingPlanTextRestore` keeps the words that were still in the opening for the nodes being returned. No open page is needed for delivery.
- The server records which exact cells it retired. For the pending Undo it fills a blank cell when its node comes back and the matching retirement still accounts for that blank. Words written or cleared later stay as they are. The exact Undo acknowledgment also lets the next queued edit continue from the words it just restored.
- **Do not blank the cell on the device at the moment of removal** to make the undo "visible". It was tried on 2026-12-07 and taken out: the blank travels in the removal command, and there it blanks the text of a node another device has kept in another role, survives a quick undo that does not know about text, and doubles the command for a long text. The removal command stays exactly what it was.
- `replaceSermonOutline` (`frontend/app/utils/sermonThoughtEdits.ts`) also runs on the server (`outlinePlacementRepair.ts`, `sermonOutlineReview.ts`). A projection meant for the device must not be added to it.

## Check

- Rule: `frontend/__tests__/utils/outlinePointRemoval.test.ts`.
- On a real engine, with the server's answer held back: `frontend/__tests__/pages/sermons/pointRemovalUndo.engine.test.tsx`, `planChangeUndo.engine.test.tsx`.
- `frontend/app/data-engine/__tests__/scenarios/sermonTextReturn.test.ts` runs the server transaction with isolated device storage. It covers later writing and clearing, repeated Undo, a plan with 110 written cells, and older plans whose first edit creates their first revision.
- A sermon used for a live check needs plan text under the point, or the check cannot see this at all (the first live check of the undo had none and passed).
