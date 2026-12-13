import { repeatedWordsPath } from '@/utils/preparationFieldValues';

import { isAuthoredStringList } from './authoredStringList';
import { equalValues, readField, writeField } from './fieldValues';
import { existingRowField, existingRowFields, replaceExistingRowField } from './rowFieldAction';

import type { RowFieldTarget } from './rowFieldAction';
import type { DocumentData, FieldValue } from './types';

/**
 * LISTS A PERSON CHANGES ONE ITEM AT A TIME: tags, marked fragments, references, words typed in a line. Whether the list has an item is the whole
 * meaning of it; the place of an item says only when it was put in. So the same two items put in on two devices in another order are no dispute.
 */
const DOCUMENT_LISTS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  sermons: [repeatedWordsPath, ['sourceNoteIds']],
  studyNotes: [['tags']],
  prayerRequests: [['tags']],
  hardQuestions: [['alternates'], ['scriptureRefs'], ['basisIds']],
};
const inRows = (field: string, leaf: string): RowFieldTarget<string[]> => ({ field, leaf, accepts: isAuthoredStringList, missing: [] });
const ROW_LISTS: Readonly<Record<string, readonly RowFieldTarget<string[]>[]>> = {
  sermons: [inRows('thoughts', 'tags'), inRows('thoughts', 'keyFragments')],
  hardQuestionThemes: [inRows('bases', 'scriptureRefs')],
  serviceOrders: [inRows('steps', 'scriptureRefs')],
};
const documentLists = Object.values(DOCUMENT_LISTS).flat(), rowLists = Object.values(ROW_LISTS).flat();

export function isItemListPath(path: readonly string[]): boolean {
  return documentLists.some(list => equalValues([...list], [...path]))
    || (path.length === 3 && path[1].startsWith('id:') && rowLists.some(({ field, leaf }) => field === path[0] && leaf === path[2]));
}

/** The saved list with what this side took out and put in. Nothing, when this side rearranged the list: then its order is an edit too. */
export function mergeItemList(base: FieldValue, mine: FieldValue, theirs: FieldValue): { value: FieldValue; conflicts: [] } | null {
  const [before, after, saved] = [base, mine, theirs].map(side => side.exists ? side.value : []);
  if (!isAuthoredStringList(before) || !isAuthoredStringList(after) || !isAuthoredStringList(saved)
    || [before, after, saved].some(list => new Set(list).size !== list.length)
    || !equalValues(before.filter(item => after.includes(item)), after.filter(item => before.includes(item)))) return null;
  return { conflicts: [], value: { exists: true, value: [...saved.filter(item => after.includes(item) || !before.includes(item)),
    ...after.filter(item => !before.includes(item) && !saved.includes(item))] } };
}

/**
 * A page once its last Save is answered. The server put both devices' items together one by one; merging its answer with the page again would take an
 * item of the other device, put in and taken out here too in the same queue, for an unsent addition.
 */
export function withAcceptedLists(collection: string, draft: DocumentData | null, accepted: DocumentData | null): DocumentData | null {
  if (!draft || !accepted) return draft;
  const lists = (DOCUMENT_LISTS[collection] ?? []).reduce((value, path) => {
    const stored = readField(accepted, [...path]);
    return equalValues(readField(value, [...path]), stored) ? value : writeField(value, [...path], stored);
  }, draft);
  return (ROW_LISTS[collection] ?? []).reduce((value, target) => {
    let rows = value[target.field];
    for (const [id, stored] of existingRowFields(accepted[target.field], target)) {
      const shown = existingRowField(rows, id, target);
      if (stored && shown && !equalValues(shown, stored)) rows = replaceExistingRowField(rows, id, stored, target) ?? rows;
    }
    return rows === value[target.field] ? value : { ...value, [target.field]: rows };
  }, lists);
}
