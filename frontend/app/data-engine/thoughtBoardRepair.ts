import { applyScopedThoughtPlacement, canonicalizeStructure, normalizeStructure, removeThoughtIdFromStructure } from '@/utils/thoughtOrdering';
import { BOARD_SECTIONS, placeThoughtInStructure, thoughtLaneOf } from '@/utils/thoughtPlace';

import { equalValues, object, readField } from './fieldValues';

import type { mergeFields } from './protocol';
import type { ConflictDetail, DocumentData, FieldChange, FieldValue, Json } from './types';
import type { Sermon, ThoughtsBySection } from '@/models/models';
import type { BoardSection, ThoughtBoardRepairCapture } from '@/utils/thoughtPlace';

export const THOUGHT_BOARD_FIELDS = ['structure', 'thoughtsBySection'] as const;

export function validThoughtBoardRepair(value: unknown, validId: (id: unknown) => boolean): value is ThoughtBoardRepairCapture {
  if (!object(value) || !validId(value.movedId) || !object(value.lane)) return false;
  const { lane, anchors } = value;
  if (!BOARD_SECTIONS.some(section => section !== 'ambiguous' && section === lane.section)
    || !validId(lane.pointId) || (lane.subPointId !== null && !validId(lane.subPointId))) return false;
  if ((value.previous !== null && !validId(value.previous)) || (value.next !== null && !validId(value.next))) return false;
  if (!Array.isArray(anchors) || !anchors.length) return false;
  const named = new Set([value.movedId]);
  return anchors.every(anchor => {
    if (!object(anchor) || !validId(anchor.id) || typeof anchor.date !== 'string' || named.has(anchor.id)) return false;
    named.add(anchor.id);
    return true;
  });
}

const board = (value: unknown) => object(value) ? normalizeStructure(value as unknown as ThoughtsBySection) : undefined;
const rowsById = (value: unknown) => new Map(Array.isArray(value) ? value.filter(object).map(row => [row.id, row]) : []);
const location = (row?: DocumentData) => row && [row.date, row.outlinePointId ?? null, row.subPointId ?? null];
const hasBoardField = (change: FieldChange, key: string) => change.path.length === 1 && change.path[0] === key;

function membershipById(value?: ThoughtsBySection) {
  const membership = new Map<string, BoardSection>();
  for (const section of BOARD_SECTIONS) {
    for (const id of value?.[section] ?? []) if (!membership.has(id)) membership.set(id, section);
  }
  return membership;
}

const boardValue = (value: ThoughtsBySection): FieldValue => ({ exists: true, value: value as unknown as Json });

function movedCardOrderChanged(opening: ThoughtsBySection, stored: ThoughtsBySection, repair: ThoughtBoardRepairCapture, live: Sermon) {
  const { lane, movedId } = repair;
  const laneIds = new Set(live.thoughts.filter(row => equalValues(thoughtLaneOf(row, lane.section, live.outline), lane)).map(row => row.id));
  const laneOrder = (structure: ThoughtsBySection) => (canonicalizeStructure({ ...live, structure })[lane.section] ?? [])
    .filter(id => laneIds.has(id));
  const before = laneOrder(opening), now = laneOrder(stored);
  const beforeIndex = before.indexOf(movedId), nowIndex = now.indexOf(movedId);
  if (beforeIndex < 0 || nowIndex < 0) return true;
  const liveIds = new Set(now);
  const liveBeforeCard = new Set(now.slice(0, nowIndex));
  return before.some((id, index) => id !== movedId && liveIds.has(id) && (index < beforeIndex) !== liveBeforeCard.has(id));
}

function replayBesideRepairedAnchor(proposed: ThoughtsBySection, rebased: ThoughtsBySection,
  repair: ThoughtBoardRepairCapture, live: Sermon): ThoughtsBySection | undefined {
  const { lane, movedId, previous, next } = repair;
  const destination = proposed[lane.section] ?? [];
  const index = destination.indexOf(movedId);
  const right = next === null ? -1 : destination.indexOf(next);
  if (index === -1 || (previous !== null && destination.indexOf(previous) >= index) || (right !== -1 && right <= index)) return;

  const lanes = new Map(live.thoughts.map(row => [row.id, thoughtLaneOf(row, lane.section, live.outline)]));
  if (!equalValues(lanes.get(movedId), lane)) return;
  const neighbours = (rebased[lane.section] ?? []).filter(id => id !== movedId && equalValues(lanes.get(id), lane));
  const named = (id: string | null) => id !== null && neighbours.includes(id);
  if (!named(previous) && !named(next)) return;

  // A gap at the end stays after newer cards that have since entered that gap.
  const left = next === null ? neighbours.at(-1) ?? previous : previous;
  return placeThoughtInStructure(rebased, live, movedId, { ...lane, previous: left, next }, repair);
}

/** Use the live memberships when the saved copy has already handled a companion row. */
export function rebaseThoughtBoardRepair(changes: FieldChange[], repair: ThoughtBoardRepairCapture, live: DocumentData, merge: typeof mergeFields) {
  const thoughts = changes.find(change => hasBoardField(change, 'thoughts'));
  const beforeRows = rowsById(thoughts?.before.value), afterRows = rowsById(thoughts?.after.value);
  const liveRows = rowsById(live.thoughts);
  const outline = live.outline as unknown as Sermon['outline'];
  const { lane, anchors } = repair;
  const conflicts: ConflictDetail[] = [];
  const projected = changes.map(change => {
    const field = THOUGHT_BOARD_FIELDS.find(key => hasBoardField(change, key));
    const proposed = field && board(change.after.value);
    if (!field || !proposed) return change;
    const other = field === 'structure' ? 'thoughtsBySection' : 'structure';
    const opening = board(change.before.value) ?? board(changes.find(item => hasBoardField(item, other))?.before.value);
    const stored = board(live[field]) ?? board(live[other]);
    const [beforeMembership, intendedMembership, liveMembership] = [opening, proposed, stored].map(membershipById);
    const companions = anchors.filter(({ id }) => beforeMembership.get(id) !== lane.section
      && intendedMembership.get(id) === lane.section && equalValues(location(beforeRows.get(id)), location(afterRows.get(id))));
    let materialized = false;
    const stale = companions.filter(({ id, date }) => {
      const before = beforeMembership.get(id);
      const current = liveRows.get(id);
      const stillInLane = current && current.date === date
        && equalValues(thoughtLaneOf(current as unknown as Sermon['thoughts'][number], lane.section, outline), lane);
      const liveSection = liveMembership.get(id);
      if (stillInLane && liveSection === lane.section) materialized = true;
      return !stillInLane || liveSection !== before;
    });
    if (!stale.length) return change;

    const staleIds = new Set(stale.map(anchor => anchor.id));
    const survivors = [...staleIds].filter(id => liveRows.has(id));
    const align = (value: ThoughtsBySection): ThoughtsBySection => {
      const without = normalizeStructure(value);
      for (const section of BOARD_SECTIONS) without[section] = (without[section] ?? []).filter(id => !staleIds.has(id));
      const result = stored && survivors.length ? applyScopedThoughtPlacement(without, stored, survivors) : without;
      return result;
    };
    const alignedOpening = opening && align(opening), alignedProposed = align(proposed);
    if (materialized && opening && alignedOpening && stored && Array.isArray(live.thoughts)) {
      const otherMembership = (value: ThoughtsBySection) => {
        const stripped = removeThoughtIdFromStructure(value, repair.movedId);
        for (const section of BOARD_SECTIONS) stripped[section] = (stripped[section] ?? []).filter(id => !staleIds.has(id));
        return boardValue(stripped);
      };
      const otherCards = merge(otherMembership(opening), otherMembership(proposed), otherMembership(stored), [field]);
      const merged = !otherCards.conflicts.length && board(otherCards.value.value);
      if (merged) {
        // Restore these companions from the live order after merging explicit changes to the other cards.
        const liveCompanions = removeThoughtIdFromStructure(stored, repair.movedId);
        const rebased = applyScopedThoughtPlacement(merged, liveCompanions, survivors);
        const sermon = live as unknown as Sermon;
        const replayed = replayBesideRepairedAnchor(proposed, rebased, { ...repair, anchors: companions }, sermon);
        if (replayed) {
          const latest = readField(live, [field]), after = boardValue(replayed);
          if (!equalValues(after, latest) && movedCardOrderChanged(opening, stored, repair, sermon)) {
            // The lists alone cannot tell whether the author also moved this card or moved a neighbour across it.
            conflicts.push({ path: [field], base: change.before, mine: after, theirs: latest });
          }
          return { ...change, before: latest, after };
        }
      }
    }
    return { ...change,
      before: alignedOpening && (change.before.exists || object(live[field])) ? boardValue(alignedOpening) : change.before,
      after: boardValue(alignedProposed),
    };
  });
  return { changes: projected, conflicts };
}
