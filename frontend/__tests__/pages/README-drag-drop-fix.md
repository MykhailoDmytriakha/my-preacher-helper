# Structure drag-and-drop verification

Thought cards on the structure page are carried by the project's own pointer mover (`app/mover/`); the page wires it in `app/(pages)/(private)/sermons/[id]/structure/hooks/useThoughtMover.ts` and names its lanes in `structure/thoughtMover.ts`. What a place stores is decided once, in `app/utils/thoughtPlace.ts`. Outline points and sub-points still use `@hello-pangea/dnd`.

- `__tests__/mover/`: the gesture and the place under the hand (lift, carry, release, call off).
- `__tests__/utils/thoughtPlace.test.ts`: a place → the stored lane, list order and number.
- `structure/__tests__/thoughtMover.test.ts`: lane ids and the place a release names (a collapsed point → the end of its lane).
- `structure/hooks/__tests__/useThoughtMover*.test.tsx`: what a release shows and stores, refusals, the board read at the drop, the AI review.
- `__tests__/components/ThoughtLanes.test.tsx`, `SortableItem.test.tsx`, `Column.test.tsx`, `OutlinePointCard.test.tsx`, `AmbiguousSection.test.tsx`: lanes and cards on a real mover — containers, entries, the open gap.

From `frontend`, run `npx jest __tests__/mover __tests__/utils/thoughtPlace.test.ts 'app/(pages)/(private)/sermons/\[id\]/structure' __tests__/components/ThoughtLanes.test.tsx`.

The former `useStructureDnd` (dnd-kit) and its route-local collision detector were removed when the mover took the thought cards (December 2026). The former `utils/dnd-handlers.ts` and three obsolete suites were removed in the September 2026 refactor; see `docs/codebase-refactoring-2026-09-07.md`. Tests do not substitute for actual pointer/touch/layout checks.
