import type { DataCommand } from './types';

type Evidence = {
  hardQuestionFieldActions?: unknown;
  hardQuestionBasisFieldActions?: unknown;
  hardQuestionBasisRowActions?: unknown;
  hardQuestionPlacement?: unknown;
};

/** Earlier bundles cannot prepare or interpret an action carrying these proofs. */
export function hasHardQuestionEvidence(value: Evidence): boolean {
  return value.hardQuestionFieldActions !== undefined || value.hardQuestionBasisFieldActions !== undefined
    || value.hardQuestionBasisRowActions !== undefined || value.hardQuestionPlacement !== undefined;
}

export function isHardQuestionEvidenceCommand(command: DataCommand): boolean {
  return command.kind === 'update' && hasHardQuestionEvidence(command);
}
