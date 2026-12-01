when: generated plan point · generatePlanPointContent · assemblePlanPointMarkdown · planPointContentCells · sub-point cells empty after generation · «Пока нет содержания» под сгенерированным пунктом · generation writes into the point only · onGenerated · stagePointResult · applyPointResult · recovered plan result · plan result offered again · result shown twice · generation does not start · showsPlanWords · openingKey · pointCellText · раскладка по подпунктам · ответ генерации в ячейки · подпункты пустые · предложение результата снова

# Apply a generated plan point

A point generated from thoughts on `/sermons/[id]/plan` is answered by the model as one group per sub-point
(`config/schemas/zod/planPointContent.zod.ts`) and assembled into ONE Markdown string
(`utils/planPointMarkdown.ts` → `assemblePlanPointMarkdown`): the route line, then `### <sub-point>` per group.
That string is what travels — kept on the device (`planPointResult.client.ts`), on the server for a reply that
came after the person left (`/api/ai/plan-results`, `storedPlanPointContent`), recovered and offered later.

The string is laid into cells at ONE moment — when it is applied — by `planPointContentCells(content, point)`:
the route stays in the point's own cell, each group goes into its sub-point's cell without its heading, a group
that matches no sub-point stays in the point's cell under its heading, a sub-point the answer has nothing for is
left out (its own words stay). A point without sub-points gets the whole string, as always.

Rules that follow from it (`usePlanActions.ts`, `useRecoveredPlanPointResults.ts`):
- **The opening is taken at the click**, before the saved-results lookup is awaited: every cell of the point
  (`pointCellText`, `plan/planNodes.ts`) and the typing version of each. Words typed while the lookup loads are
  typed while the answer is awaited. The `openingKey` digest covers all cells.
- **Only the cells the answer writes are guarded**: typing in a sub-point the answer has nothing for does not hold
  it back; typing in one it writes does (`plan.generationTextChanged`, the answer stays offered).
- **Lay out by the structure the model was shown** (`opening.point`): a sub-point renamed or moved meanwhile keeps
  its id, and reworded headings pair by the order the model saw.
- **An older fingerprint still counts** (`answerOpenings`): an app before 2026-12-01 fingerprinted the point's own
  cell alone; that is accepted when every sub-point cell the answer writes is empty — nothing there to replace.
- **"Is this answer already on screen?" compares cells, never the point's text with the string** — the cells an
  answer applied here went into (`stagedOffers`), else `showsPlanWords(visible, planPointContentCells(content,
  point))`. Comparing `generatedContent[pointId] === content` offered an applied answer again and held back the
  next generation.
- **A save that carries the answer closes it by its cells** — `closeAfterConfirmation(id, cells)`, checked against
  `readPlanText(confirmed sermon)`: a cell never moved to `planText` still shows its older text; an empty cell and
  a missing one read the same (`showsPlanWords`).
- **The screen takes the cells**: `onGenerated({ outlinePointId, cells, section })` writes each and marks each
  unsaved; the button says «Пересоздать» when any cell of the card has text — the answer replaces the card.
- **The assembler keeps every field on one line** (`oneLine`), so the only line opening with `### ` is a group heading.

Sermons generated before 2026-12-01 keep the whole text in the point's cell; «Пересоздать» lays them out.
Printing and export already skip a sub-point heading the point's text holds (`buildSectionOutlineMarkdown.ts`).
