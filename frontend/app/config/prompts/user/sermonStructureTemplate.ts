import type { SermonStructure, SermonStructureRequest, StructurePoint } from '@/utils/sermonStructure';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const list = (points: readonly StructurePoint[]): string => points.map(({ name, subPoints }, index) =>
  [`${index + 1}. ${oneLine(name)}`, ...subPoints.map(sub => `   - ${oneLine(sub)}`)].join('\n')).join('\n') || 'nothing';
const present = (structure: SermonStructure): string =>
  `INTRODUCTION\n${list(structure.introduction)}\nMAIN PART\n${list(structure.main)}\nCONCLUSION\n${list(structure.conclusion)}`;

/** The user message of one round: his thoughts under keys, and for a change the structure on the screen and what he said. */
export function createSermonStructureUserMessage({ title, verse, thoughts, present: structure, earlier, edit }: SermonStructureRequest): string {
  return [
    `SERMON: ${oneLine(title)}`,
    verse.trim() ? `TEXT: ${oneLine(verse)}` : '',
    `HIS THOUGHTS, IN THE ORDER THEY CAME:\n${thoughts.map((text, index) => `n${index + 1}: ${oneLine(text)}`).join('\n')}`,
    structure ? `THE STRUCTURE SO FAR:\n${present(structure)}` : '',
    earlier.length ? `EARLIER EDITS, in the order he said them:\n${earlier.map((said, index) => `${index + 1}. «${oneLine(said)}»`).join('\n')}` : '',
    edit ? `NEW EDIT: «${oneLine(edit)}»` : '',
  ].filter(Boolean).join('\n\n');
}
