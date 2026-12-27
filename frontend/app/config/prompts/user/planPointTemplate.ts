import { planPartOfName } from '@/utils/planLaw';
import { wordsToRead, type PlanPlace } from '@/utils/planVerses';
import { normalizeStructureTag } from '@/utils/structureTags';
import { sortSubPointsByPosition } from '@/utils/subPoints';

import type { SubPoint } from '@/models/models';
import type { PlanSentence } from '@/utils/planThoughts';

/** A thought as the plan reads it: his words, his marks, the sub-point it lies under. */
export interface PlanPointThought {
  content: string;
  tags?: string[];
  subPointId?: string | null;
}

export interface PlanPointRequest {
  sermonTitle: string;
  /** The text the whole sermon stands on («Текст из Писания»). */
  mainText: string;
  point: string;
  thoughts: PlanPointThought[];
  /** The same thoughts, sentence by sentence, with the addresses the answer is given by. */
  sentences: readonly PlanSentence[];
  keyFragments: string[];
  subPoints?: SubPoint[];
  places: PlanPlace[];
}

/**
 * The preacher's own marks on a thought. One of the five roles of the law is said by its name; any other tag of his goes
 * as he wrote it. The marks of a section («Вступление») say where a thought lies, not what it is.
 */
function marks(tags: string[] = []): string {
  const own = tags.map((tag) => tag.trim()).filter((tag) => tag && !normalizeStructureTag(tag));
  const roles = [...new Set(own.flatMap((tag) => planPartOfName(tag) ?? []))];
  const others = own.filter((tag) => !planPartOfName(tag));
  return [
    ...(roles.length ? [` [ROLE: ${roles.join(', ')}]`] : []),
    ...(others.length ? [` [his mark: ${others.join(', ')}]`] : []),
  ].join('');
}

/** A place of the list: its name and its words, or the name alone for a whole chapter or pages of verses. */
const placeLine = (place: PlanPlace): string => {
  const words = wordsToRead(place);
  return `- ${place.label}${words ? ` = ${words}` : ' (named without its words: give its name alone)'}`;
};

export const placesForPrompt = (places: readonly PlanPlace[]): string => places.map(placeLine).join('\n');

/** The user message of one plan point: the sermon, the places with the Bible's words, then the thoughts in his order. */
export function createPlanPointContentUserMessage({ sermonTitle, mainText, point, thoughts, sentences, keyFragments, subPoints, places }: PlanPointRequest): string {
  const ordered = sortSubPointsByPosition(subPoints);
  const nameOf = (id?: string | null) => ordered.find((subPoint) => subPoint.id === id)?.text;
  const thoughtList = [...new Map(sentences.map(({ thought, source }) => [thought, source]))].map(([thought, source]) => {
    const { tags, subPointId } = thoughts[source];
    const under = nameOf(subPointId);
    const own = sentences.filter((sentence) => sentence.thought === thought).map(({ id, text }) => `${id} | ${text}`);
    return [`THOUGHT ${thought}${under ? ` [sub-point: ${under}]` : ''}${marks(tags)}`, ...own].join('\n');
  });
  return [
    `SERMON: ${sermonTitle}`,
    mainText.trim() ? `MAIN TEXT OF THE SERMON (context; it leads here only when the thoughts below speak of it): ${mainText.trim()}` : '',
    `OUTLINE POINT: ${point}`,
    ordered.length ? `SUB-POINTS (his own division: every step stands under one of them; a thought marked with a sub-point goes to a step of that sub-point, any other where it fits best):\n${ordered.map((subPoint, index) => `${index + 1}. ${subPoint.text}`).join('\n')}` : '',
    places.length ? `PLACES (his Bible's own words):\n${placesForPrompt(places)}` : 'PLACES: none — the thoughts name no Scripture, so every place field stays null or empty.',
    thoughtList.join('\n\n'),
    keyFragments.length ? `WORDS HE UNDERLINED (keep them where their thought stands):\n${keyFragments.map((fragment) => `- ${fragment}`).join('\n')}` : '',
    '--------------------------------',
    `Answer for ${places.length} places and for every one of the ${sentences.length} sentences, ${sentences[0]?.id ?? '1.1'} to ${sentences[sentences.length - 1]?.id ?? '1.1'}.`,
  ].filter(Boolean).join('\n\n');
}
