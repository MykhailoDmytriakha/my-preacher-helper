import { placesForPrompt, type PlanPointThought } from '@/config/prompts/user/planPointTemplate';

import type { PlanStyle } from '@/api/clients/planTypes';
import type { AddressedLine, PlanEditCell } from '@/utils/planLineEdits';
import type { PlanPlace } from '@/utils/planVerses';

const VOLUME: Record<PlanStyle, string> = { memory: 'short', narrative: 'medium', exegetical: 'detailed' };

export interface PlanPointEditRequest {
  sermonTitle: string;
  mainText: string;
  point: string;
  style: PlanStyle;
  thoughts: readonly PlanPointThought[];
  places: readonly PlanPlace[];
  cells: readonly PlanEditCell[];
  lines: readonly AddressedLine[];
  earlier: readonly string[];
  edit: string;
}

const kindOf = ({ kind, part }: AddressedLine): string => (kind === 'part' ? part ?? 'plain' : kind === 'text' || kind === 'raw' ? 'plain' : kind);
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const wordsOf = ({ kind, words }: AddressedLine): string => (kind === 'step' || kind === 'verse' ? oneLine(words).replace(/^\*+|\*+$/g, '') : oneLine(words) || '(the name alone, its lines follow)');

/** The user message of one round: the plan under addresses, his thoughts, the edits before and the new one last. */
export function createPlanPointEditUserMessage({ sermonTitle, mainText, point, style, thoughts, places, cells, lines, earlier, edit }: PlanPointEditRequest): string {
  const plan = cells.map(({ title }, cell) => [
    `CELL ${cell}${cell ? ` (sub-point «${oneLine(title)}»)` : ''}`,
    ...lines.filter((line) => line.cell === cell).map((line) => `${line.id} ${kindOf(line)} | ${wordsOf(line)}`),
  ].join('\n'));
  return [
    `SERMON: ${sermonTitle}`,
    mainText.trim() ? `MAIN TEXT OF THE SERMON: ${mainText.trim()}` : '',
    `POINT: ${point}`,
    `VOLUME: ${VOLUME[style]}`,
    `PLACES (his Bible's own words):\n${places.length ? placesForPrompt(places) : 'none'}`,
    `THOUGHTS (what the plan was made from):\n${thoughts.map(({ content }, index) => `${index + 1}. ${oneLine(content)}`).join('\n') || 'none'}`,
    `PRESENT PLAN:\n${plan.join('\n\n')}`,
    earlier.length ? `EARLIER EDITS, in the order he said them:\n${earlier.map((said, index) => `${index + 1}. «${oneLine(said)}»`).join('\n')}` : 'EARLIER EDITS: none',
    `NEW EDIT: «${oneLine(edit)}»`,
  ].filter(Boolean).join('\n\n');
}
