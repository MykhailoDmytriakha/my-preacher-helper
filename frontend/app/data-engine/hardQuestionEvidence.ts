import type { DataCommand } from './types';

type Evidence = {
  hardQuestionFieldActions?: unknown;
  hardQuestionBasisFieldActions?: unknown;
  hardQuestionBasisRowActions?: unknown;
  hardQuestionPlacement?: unknown;
  hardQuestionThemeMoves?: unknown;
  hardQuestionThemeOrderSeen?: unknown;
};

/** Earlier bundles cannot prepare or interpret an action carrying these proofs. */
export function hasHardQuestionEvidence(value: Evidence): boolean {
  return value.hardQuestionFieldActions !== undefined || value.hardQuestionBasisFieldActions !== undefined
    || value.hardQuestionBasisRowActions !== undefined || value.hardQuestionPlacement !== undefined
    || value.hardQuestionThemeMoves !== undefined || value.hardQuestionThemeOrderSeen !== undefined;
}

export const HARD_QUESTION_GROUP_TITLE_CAPABILITY = 'hard-question-group-title';

export function hardQuestionCommandCapability(command: DataCommand) {
  if (command.kind !== 'update') return;
  if (command.hardQuestionGroupTitleActions !== undefined) return HARD_QUESTION_GROUP_TITLE_CAPABILITY;
  if (hasHardQuestionEvidence(command)) return 'hard-question-evidence';
}
