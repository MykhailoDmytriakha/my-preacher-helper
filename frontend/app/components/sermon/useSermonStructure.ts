import { useCallback, useEffect, useRef, useState } from 'react';

import { useWindowDraft } from '@/hooks/useWindowDraft';
import { askSermonStructure } from '@/services/sermonStructure.service';
import { isUsageCapReachedError } from '@/services/usageLimits';
import { failureWords, type FailureWords } from '@/utils/actionFailureMessage';
import { aiResultErrorCode } from '@/utils/aiResultAttempt.client';
import { AI_RESULT_UNAVAILABLE } from '@/utils/aiResultOperation';
import { newClientId } from '@/utils/clientId';
import { isKnownOffline } from '@/utils/connectivity';
import { countOutlinePoints } from '@/utils/outlineTemplates';
import { cleanStructure, saidBehind, sameStructure, structureDraft, structureNames, structureOfOutline, thoughtsForStructure,
  type SermonStructure, type SermonStructureRequest, type StructureDraft, type StructureRound } from '@/utils/sermonStructure';

import type { Sermon } from '@/models/models';
import type { SectionKey } from '@/utils/outlineDnd';

const NOTHING: StructureDraft = { rounds: [], atId: null, text: '' };
/** The place of a name: a point of a part, or a sub-point of that point. */
export interface NamePlace { section: SectionKey; point: number; sub?: number }

const withName = (structure: SermonStructure, { section, point, sub }: NamePlace, name: string): SermonStructure => ({
  ...structure,
  [section]: structure[section].map((own, at) => (at !== point ? own
    : sub === undefined ? { ...own, name } : { ...own, subPoints: own.subPoints.map((words, index) => (index === sub ? name : words)) })),
});
const newNames = (structure: SermonStructure, before: SermonStructure): string[] => {
  const had = new Set(structureNames(before).map(name => name.toLocaleLowerCase()));
  return structureNames(structure).filter(name => !had.has(name.toLocaleLowerCase()));
};

/** What the model is asked, and the round it is said over: without words, or with nothing on the screen, the thoughts alone. */
function questionOver({ rounds, atId }: StructureDraft, sermon: Sermon, words: string | null): { request: SermonStructureRequest; over: string | null } {
  const at = words === null ? undefined : rounds.find(({ id }) => id === atId);
  return {
    over: at?.id ?? null,
    request: {
      title: sermon.title ?? '', verse: sermon.verse ?? '', thoughts: thoughtsForStructure(sermon),
      present: at ? cleanStructure(at.structure) : null, earlier: at ? saidBehind(rounds, at.id) : [], edit: at ? words : null,
    },
  };
}
const refusalOf = (cause: unknown, change: boolean, spent: boolean): FailureWords => (isUsageCapReachedError(cause) || (spent && aiResultErrorCode(cause) === AI_RESULT_UNAVAILABLE)
  ? { key: 'settings.usage.aiUsageExhausted' } : failureWords(cause, change ? 'structure.overview.editFailed' : 'structure.overview.failed'));

/**
 * THE STRUCTURE HE IS LOOKING FOR, ROUND AFTER ROUND, until he accepts it. Lives above the window: closed while the model
 * answers and opened again, it is all there; left with the page, the rounds and his words wait on this device — also after a
 * structure is accepted: the other versions and what he had not sent yet are nowhere else — and an
 * answer nobody saw is given by the server when the same thing is asked again (`sermonStructure.service.ts`).
 */
export function useSermonStructure(sermon: Sermon, spent = false) {
  const [held, setHeld] = useState<StructureDraft>(NOTHING);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<FailureWords | null>(null);
  const draft = useWindowDraft<StructureDraft>({ place: 'sermon-structure', record: sermon.id, value: held, opening: NOTHING });
  const now = useRef({ held, sermon, spent });
  now.current = { held, sermon, spent };
  const working = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // What was left here last time comes back by itself: it belongs to this very sermon, and nothing stands in its way yet.
  const { offered, restore, discard } = draft;
  useEffect(() => {
    if (!offered) return;
    const kept = structureDraft.safeParse(offered);
    if (kept.success) restore(() => setHeld(previous => (previous.rounds.length || previous.text ? previous : kept.data)));
    // What this version cannot read as versions is still his words in the field: they are never dropped with the rest.
    else if (typeof offered.text === 'string' && offered.text.trim()) restore(() => setHeld(previous => (previous.text ? previous : { ...previous, text: offered.text })));
    else discard();
  }, [offered, restore, discard]);

  const { rounds, atId, text } = held;
  const index = Math.max(0, rounds.findIndex(({ id }) => id === atId));
  const round: StructureRound | undefined = rounds[index];

  /** Without words — the structure his thoughts hold; with them — the one on the screen, changed. */
  const ask = useCallback(async (words: string | null) => {
    if (working.current) return;
    if (isKnownOffline()) { setError({ key: 'structure.overview.offline' }); return; }
    const { request, over } = questionOver(now.current.held, now.current.sermon, words);
    working.current = true;
    setAsking(true);
    setError(null);
    try {
      const { structure, acknowledge } = await askSermonStructure(now.current.sermon.id, request, { recoverOnly: now.current.spent });
      // The page is gone: the answer stays with the server for the next time it is asked.
      if (!alive.current) return;
      acknowledge();
      if (request.present && sameStructure(structure, request.present)) { setError({ key: 'structure.overview.same' }); return; }
      const next: StructureRound = {
        id: newClientId(), parent: over, said: request.edit, structure, fresh: request.present ? newNames(structure, request.present) : [],
      };
      // Words said while the answer was on its way stay for the next round; the ones it answers leave the field.
      setHeld(previous => {
        const typed = previous.text.trimStart();
        return { rounds: [...previous.rounds, next], atId: next.id, text: words && typed.startsWith(words) ? typed.slice(words.length).trimStart() : previous.text };
      });
    } catch (cause) {
      if (alive.current) setError(refusalOf(cause, request.edit !== null, now.current.spent));
    } finally {
      working.current = false;
      if (alive.current) setAsking(false);
    }
  }, []);

  /**
   * The window opens on what the sermon has: its own points when there are any, else the last round, else the thoughts are
   * read. With words waiting in the field it opens where they were said: sent over another version, they would change that one.
   */
  const begin = useCallback(() => {
    const { held: { rounds: known, atId: here, text: waiting }, sermon: shown } = now.current;
    setError(null);
    if (waiting.trim() && known.some(({ id }) => id === here)) return;
    if (!countOutlinePoints(shown.outline)) { if (!known.length) void ask(null); return; }
    const own = structureOfOutline(shown.outline);
    const same = known.find(({ id, structure }) => id === here && sameStructure(structure, own)) ?? known.findLast(({ structure }) => sameStructure(structure, own));
    if (same) { setHeld(previous => ({ ...previous, atId: same.id })); return; }
    const next: StructureRound = { id: newClientId(), parent: null, said: null, own: true, structure: own, fresh: [] };
    setHeld(previous => ({ ...previous, rounds: [...previous.rounds, next], atId: next.id }));
  }, [ask]);

  const goTo = (at: number) => setHeld(previous => ({ ...previous, atId: previous.rounds[at]?.id ?? previous.atId }));
  const setText = useCallback((change: (previous: string) => string) => setHeld(previous => ({ ...previous, text: change(previous.text) })), []);
  const rename = (place: NamePlace, name: string) => setHeld(previous => ({
    ...previous, rounds: previous.rounds.map(own => (own.id === round?.id ? { ...own, structure: withName(own.structure, place, name) } : own)),
  }));
  return { rounds, index, round, text, setText, asking, error, setError, begin, ask, goTo, rename, dialog: draft.dialog };
}
export type SermonStructureWork = ReturnType<typeof useSermonStructure>;
