import { beforeCreation, latestQueued, shownAfter } from './editedVersion';
import { readManualScopeIdentity } from './editorIdentity';
import { equalValues, writeField } from './fieldValues';
import { changedManualPaths, manualConflictPath, projectManualSelection, readManualField, sameManualSelection, type ManualPath } from './manualScope';
import { diffFields, mergeDocumentFields } from './protocol';
import { replaySavedChoiceDelta } from './savedDelta';

import type { CommitRequest } from './commits';
import type { SessionCheckpoint } from './session';
import type { DocumentData, FieldValue, ResourceSnapshot } from './types';

/** The own Saves a screen has shown and still waits for: their order, and the document on the screen right after each. */
export type ShownSaves = Readonly<Record<string, { generation: number; screen: DocumentData | null }>>;
export const shownSaves = (pending: SessionCheckpoint['pending']): ShownSaves =>
  Object.fromEntries(Object.entries(pending).map(([id, saved]) => [id, { generation: saved.generation, screen: shownAfter(saved) }]));

/** The fields in which the screen differed from the predecessor's own copy: there the person saw their Saves of other branches. */
export type LineOpening = readonly { field: string; value: FieldValue }[];

export const withLineOpening = (value: DocumentData | null, opening: LineOpening | undefined): DocumentData | null =>
  value && opening ? opening.reduce((document, item) => writeField(document, [item.field], item.value), value) : value;

/** The predecessor as the screen showed it when this Save was made. */
export const shownPredecessor = (record: CommitRequest, predecessor: CommitRequest): CommitRequest =>
  record.lineOpening ? { ...predecessor, value: withLineOpening(predecessor.value, record.lineOpening) } : predecessor;

/** The document a Save was made on. Undefined when the Save before it has already left the queue. */
export function openedOn(request: CommitRequest, requests: ReadonlyMap<string, CommitRequest>): DocumentData | null | undefined {
  if (request.branchOpening !== undefined) return request.branchOpening;
  const parent = request.predecessor ? requests.get(request.predecessor) : undefined;
  if (request.predecessor && !parent) return undefined;
  return parent ? shownPredecessor(request, parent).value : request.baseline.value;
}

/**
 * ONE PERSON EDITS ONE DOCUMENT IN ONE LINE. A form saves from a copy of its own, without the words of the page that still wait,
 * so the queue of a document can have several branches. A branch is how the queue delivers, it says nothing about what the
 * person saw. The next edit stands on every own Save this screen has shown: it starts from their words, and its predecessor is
 * the latest of them that wrote the field, whichever editor or form captured it. A Save of another tab is not among them, even
 * when it has joined this queue: the person did not look at it here (`knows`).
 */
export function ownLine(saved: ResourceSnapshot, draft: DocumentData | null, predecessor: CommitRequest | undefined, records: readonly CommitRequest[],
  { shown: shownOn, knows, editorId }: { shown: ShownSaves; knows: (request: CommitRequest) => boolean; editorId: string }): { baseline: ResourceSnapshot; predecessor: CommitRequest | undefined; records: readonly CommitRequest[]; opening?: LineOpening } {
  const asSaved = { baseline: saved, predecessor, records };
  if (!predecessor?.value || !draft || !knows(predecessor)) return asSaved;
  const requests = new Map(records.map(request => [request.id, request]));
  const onScreen = shownLine(records, shownOn, knows), line = onScreen.filter(({ value, state }) => value && state !== 'refused' && state !== 'conflict');
  const branch = new Set<string>();
  for (let request: CommitRequest | undefined = predecessor; request && !branch.has(request.id); request = requests.get(request.predecessor ?? '')) branch.add(request.id);
  const latest = onScreen[onScreen.length - 1], { screen } = shownOn[latest?.id] ?? { screen: null };
  if (line.every(request => branch.has(request.id)) && (latest?.id !== predecessor.id || !screen || equalValues(screen, predecessor.value))) return asSaved;

  // A form opened before the document reached the server stands on the copy a later Save of the line already knows.
  const baseline = (beforeCreation(saved) && line.findLast(request => request.baseline.metadata)?.baseline) || saved;
  const shown = !screen ? predecessor.value : readManualScopeIdentity(editorId) ? shownInForm(predecessor.value, draft, screen) : screen;
  const changes = shown === predecessor.value ? [] : diffFields(predecessor.value, shown);
  const opened = changes.length ? { opening: changes.map(({ path: [field], after }) => ({ field, value: after })) } : {};
  // Every Save before this one waits for the person's decision: they prove nothing, yet their words were on the screen.
  if (!line.length) return { baseline, predecessor: { ...predecessor, value: shown }, records, ...opened };

  const linked = new Map(line.map((request, index) => {
    const previous = index ? line[index - 1].id : request.predecessor;
    return [request.id, previous === request.predecessor && !request.lineOpening ? request
      : { ...request, predecessor: previous, branchOpening: openedOn(request, requests) ?? null }];
  }));
  const last = linked.get(line[line.length - 1].id)!, opening = openedOn(last, requests);
  // The last Save, told on the document the screen showed: the same change, without the gaps of its own copy.
  const tip = { ...last, value: shown, branchOpening: opening && last.value !== shown ? replaySavedChoiceDelta(baseline.resource, last.value, opening, shown) : opening ?? null };
  return { baseline, predecessor: tip, records: records.map(request => linked.get(request.id) ?? request), ...opened };
}

/** The own Saves this screen has shown, in the order they were made. A withdrawn Save has left the line. */
function shownLine(records: readonly CommitRequest[], shownOn: ShownSaves, knows: (request: CommitRequest) => boolean): CommitRequest[] {
  const requests = new Map(records.map(request => [request.id, request]));
  return Object.entries(shownOn).sort(([, first], [, second]) => first.generation - second.generation).flatMap(([id]) => {
    const request = requests.get(id);
    return request && knows(request) && !request.atomic && request.state !== 'cancelled' ? [request] : [];
  });
}

const within = (path: ManualPath, other: ManualPath) => path.length <= other.length && path.every((part, index) => equalValues(part, other[index]));
export const overlaps = (path: ManualPath, other: ManualPath) => within(path, other) || within(other, path);
const changedPaths = (request: CommitRequest, requests: ReadonlyMap<string, CommitRequest>) =>
  changedManualPaths(openedOn(request, requests) ?? request.baseline.value, request.value);

/**
 * Where a new Save stands in the line. Its predecessor says how the queue delivers it. This says what the person did: after
 * which other waiting Saves he made it, and whose words among them he changed again.
 */
export function placeInLine(follows: CommitRequest | undefined, opening: DocumentData | null, value: DocumentData | null, records: readonly CommitRequest[],
  { shown, knows }: { shown: ShownSaves; knows: (request: CommitRequest) => boolean }): Pick<CommitRequest, 'madeAfter' | 'continues'> {
  const line = shownLine(records, shown, knows), last = line[line.length - 1];
  if (!last || (line.length === 1 && last.id === follows?.id)) return {};
  const requests = new Map(records.map(request => [request.id, request]));
  const branch = new Set<string>();
  for (let request = follows; request && !branch.has(request.id); request = requests.get(request.predecessor ?? '')) branch.add(request.id);
  const beside = line.filter(request => !branch.has(request.id) && request.state !== 'acknowledged');
  const changed = beside.length ? changedManualPaths(opening, value) : [];
  const continues = beside.filter(request => changedPaths(request, requests).some(path => changed.some(other => overlaps(path, other)))).map(({ id }) => id);
  return { ...(beside.length && { madeAfter: beside.map(({ id }) => id) }), ...(continues.length && { continues }) };
}

/** A Save waits for the earlier own Saves whose words it changes again, whichever branch of the queue they are in. */
export const waitsForOwnWords = ({ continues }: CommitRequest, records: readonly CommitRequest[]): boolean =>
  Boolean(continues?.length) && records.some(record => continues!.includes(record.id) && !['acknowledged', 'cancelled'].includes(record.state));

/** The Saves this one depends on: withdrawing one of them withdraws it. */
export const dependsOn = ({ predecessor, settledHardQuestionRankPredecessor, continues = [] }: CommitRequest): readonly string[] =>
  predecessor && !settledHardQuestionRankPredecessor ? [predecessor, ...continues] : continues;

/** The Saves the person had made before this one, as far as the queue still knows. A withdrawn Save has left the line. */
function madeBefore(request: CommitRequest, byId: ReadonlyMap<string, CommitRequest>, seen = new Set<string>()): CommitRequest[] {
  return [...new Set([...dependsOn(request), ...request.madeAfter ?? []])].flatMap(id => {
    const previous = byId.get(id);
    if (!previous || seen.has(id)) return [];
    if (previous.state !== 'cancelled') return [previous];
    return madeBefore(previous, byId, new Set([...seen, id]));
  });
}

/** The Saves in the order the person made them. Undefined when two of them do not know each other: then nothing may guess. */
function inOrder(unfinished: readonly CommitRequest[], byId: ReadonlyMap<string, CommitRequest>): CommitRequest[] | undefined {
  const earlier = new Map<string, Set<string>>();
  const collect = (request: CommitRequest, path: readonly string[]): Set<string> => {
    const known = earlier.get(request.id);
    if (known) return known;
    if (path.includes(request.id)) throw new Error('Invalid submitted-work dependency cycle');
    const all = new Set<string>();
    for (const previous of madeBefore(request, byId)) { all.add(previous.id); collect(previous, [...path, request.id]).forEach(id => all.add(id)); }
    earlier.set(request.id, all);
    return all;
  };
  unfinished.forEach(request => collect(request, []));
  const line = [...earlier].sort(([, one], [, other]) => one.size - other.size).map(([id]) => byId.get(id)!);
  return line.every((request, index) => !index || earlier.get(request.id)!.has(line[index - 1].id)
    || (request.state === 'acknowledged' && line[index - 1].state === 'acknowledged')) ? line : undefined;
}

/** What a Save itself changed: the document it was made on and the one it saved. */
function ownChange(request: CommitRequest, byId: ReadonlyMap<string, CommitRequest>): { opening: DocumentData | null; value: DocumentData | null } {
  const opening = openedOn(request, byId);
  return opening === undefined && request.initialized ? { opening: request.working.value, value: request.intended } : { opening: opening ?? null, value: request.value };
}
const replayed = (request: CommitRequest, byId: ReadonlyMap<string, CommitRequest>, over: DocumentData | null): DocumentData | null => {
  const { opening, value } = ownChange(request, byId);
  return replaySavedChoiceDelta(request.baseline.resource, opening, value, over);
};
const savedCopy = (request: CommitRequest) => request.initialized ? request.intended : request.value;

export interface LineStep { request: CommitRequest; /** The document on the screen right after this Save. */ screen: DocumentData | null }
/**
 * The queue of one document read as one line: its unfinished Saves in the order the person made them, whatever branch each is
 * delivered in. A form's own copy lacks the words of the page, so only what it changed is laid over the Save before it.
 * Undefined when they are not one line: the Save of another tab was never on this screen, and nothing may guess its place.
 */
export function readLine(requests: readonly CommitRequest[], unfinished: readonly CommitRequest[]): LineStep[] | undefined {
  const byId = new Map(requests.map(request => [request.id, request]));
  const line = inOrder(unfinished, byId);
  if (!line) return undefined;
  if (line.some(request => request.predecessor && !byId.has(request.predecessor) && !request.initialized)) return undefined;
  const steps: LineStep[] = [];
  for (const request of line) {
    const last = steps[steps.length - 1];
    steps.push({ request, screen: !last ? savedCopy(request) : last.screen === openedOn(request, byId) ? request.value : replayed(request, byId, last.screen) });
  }
  return steps;
}

/** The screen after the last Save, with what the server has brought since: only the rest of the draft is typed by the person. */
function withStored(screen: DocumentData | null, { draft, confirmed: { value: stored } }: SessionCheckpoint, opened: DocumentData | null): DocumentData | null {
  if (!screen || !draft || !stored) return screen;
  const brought = changedManualPaths(screen, draft).filter(path => sameManualSelection(draft, stored, path) && !sameManualSelection(opened, stored, path));
  try { return projectManualSelection(screen, draft, brought); } catch { return screen; }
}

/**
 * With nothing typed since the last Save, whatever the screen holds beyond it was brought by the server. Those are not the
 * person's words: every waiting Save stands on them, and no answer may save them as his or ask him about them.
 */
export function withStoredWords(checkpoint: SessionCheckpoint): SessionCheckpoint {
  const { draft, confirmed, conflicts, editGeneration, pending } = checkpoint, last = latestQueued(checkpoint), screen = last && shownAfter(last);
  if (!draft || !screen || last.generation !== editGeneration || equalValues(draft, screen)) return checkpoint;
  const brought = changedManualPaths(screen, draft).filter(path => sameManualSelection(draft, confirmed.value, path)
    && !conflicts.some(conflict => overlaps(path, manualConflictPath(conflict.path))));
  if (!brought.length) return checkpoint;
  try {
    return { ...checkpoint, pending: Object.fromEntries(Object.entries(pending).map(([id, item]) => [id, item.value ? { ...item,
      value: projectManualSelection(item.value, draft, brought.filter(path => sameManualSelection(item.value, screen, path))) } : item])) };
  } catch { return checkpoint; } // A row is gone on one of the sides: the answer reads the Saves as they were made.
}

export interface AnsweredLine {
  /** The own Saves that wait beside the question. */
  beside: readonly string[];
  /** Saves that only waited behind the answered one: they go on under a new identity, with their own words, time and opening. */
  renewed: readonly CommitRequest[];
  /** The answered Save and those that go with it, as one chain: each made on the one before it. */
  chain(requests: readonly CommitRequest[]): CommitRequest[];
  /** The screen as this question sees it: without the words of the Saves it does not speak for. */
  view(checkpoint: SessionCheckpoint): SessionCheckpoint;
  /** The decided document with what the person saved after the answered Save in fields nobody compared. */
  withLaterWords(decided: DocumentData | null): DocumentData | null;
  /** The decided screen with those Saves and their words on it again. */
  restore(decided: SessionCheckpoint): SessionCheckpoint;
}

/** Links between the Saves of a queue, inside the evidence of their fields too, after some of them got a new identity or were withdrawn. */
function relinked<Value>(value: Value, identity: ReadonlyMap<string, string | undefined>): Value {
  if (Array.isArray(value)) return value.map(item => relinked(item, identity)) as Value;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => key !== 'predecessorOperationId' || typeof item !== 'string' || !identity.has(item)
    ? [[key, relinked(item, identity)]] : identity.get(item) ? [[key, identity.get(item)]] : [])) as Value;
}

type Renew = (index: number) => Pick<CommitRequest, 'id' | 'editorId' | 'editGeneration'>;
/** The later Saves of the page that speak of none of the compared fields, as Saves of their own over the copy they were made on. */
function renewSaves([first, ...later]: readonly CommitRequest[], asked: readonly ManualPath[], byId: ReadonlyMap<string, CommitRequest>, renew: Renew): Map<string, CommitRequest> {
  const renewed = new Map<string, CommitRequest>(), gone = new Map<string, string | undefined>([[first.id, undefined]]);
  for (const request of later) {
    const changed = changedPaths(request, byId), behind = request.predecessor ? renewed.get(request.predecessor) : undefined;
    if (request.editorId === first.editorId || request.atomic || !request.baseline.value || request.continues?.some(id => gone.has(id) && !gone.get(id))
      || changed.some(path => asked.some(other => overlaps(path, other)))) { gone.set(request.id, undefined); continue; }
    const identity = renew(renewed.size), value = replayed(request, byId, behind ? behind.value : request.baseline.value);
    gone.set(request.id, identity.id);
    const { lineOpening: _opening, madeAfter: _after, continues, ...kept } = request;
    const links = continues?.flatMap(id => gone.has(id) ? gone.get(id) ?? [] : [id]);
    renewed.set(request.id, { ...relinked(kept, gone), ...identity, predecessor: behind?.id ?? null, value, intended: value, working: request.baseline, revision: 0,
      ...(links?.length && { continues: links }) });
  }
  return renewed;
}

/**
 * ONE QUESTION IS ABOUT ONE SAVE AND ITS CONTINUATION. Other own Saves of the line may still wait, on their way or with a
 * question of their own. The answer does not speak for them: they keep their place in the queue and their words on the screen.
 * Undefined when nothing waits beside the question and its Saves already follow one another.
 */
export function readAnsweredLine(all: readonly CommitRequest[], requests: readonly CommitRequest[], pending: SessionCheckpoint['pending'], renew?: Renew, always = false): AnsweredLine | undefined {
  const byId = new Map(requests.map(request => [request.id, request]));
  const [first] = all, { resource } = first.baseline, asked = first.result?.kind === 'conflict' ? first.result.conflicts : [];
  const compared = asked.length ? asked.map(({ path }) => manualConflictPath(path)) : changedPaths(first, byId);
  const renewed = renew ? renewSaves(all, compared, byId, renew) : new Map<string, CommitRequest>();
  const scope = all.filter(({ id }) => !renewed.has(id)), last = scope[scope.length - 1], answered = new Set(scope.map(({ id }) => id));
  const beside = Object.entries(pending).filter(([id]) => !answered.has(id)).sort(([, one], [, other]) => one.generation - other.generation)
    .flatMap(([id, item]) => {
      const request = renewed.get(id) ?? byId.get(id);
      return request ? [{ request, item: renewed.has(id) ? { ...relinked(item, new Map(all.map(old => [old.id, renewed.get(old.id)?.id]))), generation: request.editGeneration, value: request.value } : item }] : [];
    }).sort((one, other) => one.item.generation - other.item.generation);
  // Nothing but this question, and the screen shows no more than its own Saves: the ordinary answer.
  if (!always && !beside.length && scope.every(({ id, value, lineOpening, continues }) => !lineOpening && !continues
    && (!pending[id]?.screen || equalValues(pending[id].screen, value)))) return undefined;
  const copies = new Map<string, DocumentData | null>();
  scope.forEach((request, index) => {
    const previous = scope[index - 1];
    copies.set(request.id, previous ? replayed(request, byId, copies.get(previous.id)!) : savedCopy(request));
  });
  const fresh = new Set(renewed.values()), waiting = new Map([...byId, ...[...renewed.values()].map(request => [request.id, request] as const)]);
  return {
    beside: beside.map(({ request }) => request.id),
    renewed: beside.flatMap(({ request }, index) => fresh.has(request) ? [{ ...request, ...(index && { madeAfter: beside.slice(0, index).map(item => item.request.id) }) }] : []),
    chain: records => records.filter(({ id }) => !renewed.has(id)).map(record => {
      const index = scope.findIndex(({ id }) => id === record.id);
      const { lineOpening: _opening, madeAfter: _after, continues: _continues, ...chained } = record;
      return index < 0 ? record : { ...chained, value: copies.get(record.id)!, ...(index && { predecessor: scope[index - 1].id }) };
    }),
    view: checkpoint => {
      const held = Object.entries(checkpoint.pending).filter(([id]) => answered.has(id));
      const end = latestQueued(checkpoint), copy = copies.get(last.id) ?? null, answer = copies.get(first.id);
      // Other Saves accepted meanwhile moved the confirmed copy on. The question is about the copy its own Save was made on.
      const confirmed = first.initialized ? first.working : first.baseline, stored = checkpoint.remoteCandidate ?? checkpoint.confirmed;
      const draft = !end ? checkpoint.draft : end.generation === checkpoint.editGeneration ? copy
        : replaySavedChoiceDelta(resource, withStored(shownAfter(end), checkpoint, confirmed.value), checkpoint.draft, copy);
      const shown = asked.length ? checkpoint.conflicts.filter(({ path }) => asked.some(item => equalValues(item.path, path))) : checkpoint.conflicts;
      return { ...checkpoint, confirmed, remoteCandidate: asked.length || !equalValues(stored, confirmed) ? stored : null, editGeneration: Math.max(checkpoint.editGeneration, ...[...renewed.values()].map(request => request.editGeneration)),
        draft,
        pending: Object.fromEntries(held.map(([id, { screen: _screen, ...item }]) => [id, { ...item, value: copies.get(id) ?? null }])),
        // «Mine» of the answer is what its Save carried. On the screen it is the latest wording.
        conflicts: last === first || !draft || !answer ? shown : shown.map(conflict => equalValues(conflict.mine, readManualField(answer, conflict.path))
          ? { ...conflict, mine: readManualField(draft, conflict.path) } : conflict) };
    },
    withLaterWords: decided => {
      const answer = copies.get(first.id), latest = copies.get(last.id);
      if (last === first || !answer || !latest) return decided;
      try { return replaySavedChoiceDelta(resource, answer, projectManualSelection(latest, answer, compared), decided); }
      catch { return decided; } // The compared row is gone: the words written in it wait as a copy of their own.
    },
    restore: decided => {
      const { value } = decided.confirmed;
      if (!beside.length || !value) return decided;
      let screen: DocumentData | null = value;
      const own = beside.map(({ request, item }): [string, SessionCheckpoint['pending'][string]] => {
        screen = replayed(request, waiting, screen);
        return [request.id, { ...item, ...(screen && { screen }) }];
      });
      const over = (document: DocumentData | null) => replaySavedChoiceDelta(resource, value, document, screen);
      const saved = Object.entries(decided.pending).map(([id, item]): typeof own[number] => [id, { ...item, ...(item.value && { screen: over(item.value)! }) }]);
      const line = [...own, ...saved].sort(([, one], [, other]) => one.generation - other.generation), tip = saved.length ? saved[saved.length - 1][1].value : value;
      const editGeneration = Math.max(decided.editGeneration, ...line.map(([, item]) => item.generation));
      // Nothing is typed beyond the waiting Saves: the screen is the one right after the last of them.
      if (equalValues(decided.draft, tip)) line[line.length - 1][1].generation = editGeneration;
      const draft = over(decided.draft);
      return { ...decided, editGeneration, pending: Object.fromEntries(line), draft, dirty: !equalValues(draft, value) };
    },
  };
}

/** A form carries only its own fields. Of the words saved outside it, those count that its Save replaces. */
function shownInForm(opened: DocumentData, draft: DocumentData, screen: DocumentData): DocumentData {
  const replaced = mergeDocumentFields(opened, draft, screen).conflicts;
  if (!replaced.length) return opened;
  try { return projectManualSelection(opened, screen, replaced.map(({ path }) => manualConflictPath(path))); } catch { return opened; }
}

/** A Save of another branch carries a field as its own copy had it. Only a Save that changed the field speaks about it. */
export function carriesUntouched(request: CommitRequest, read: (document: DocumentData | null) => unknown): boolean {
  return request.branchOpening !== undefined && equalValues(read(request.branchOpening) ?? null, read(request.value) ?? null);
}

/**
 * A field comparison shows the current draft, even when an earlier Save got the answer. Only extend a single
 * Save to successive edits here. A borrowed form, another editor's text or tied generations need the document
 * review. The controller still verifies the actual chain before either choice can retire it.
 */
export function hasOwnWaitingSaves({ pending, draft, editGeneration }: SessionCheckpoint): boolean {
  const saves = Object.values(pending);
  if (saves.length <= 1) return saves.length === 1;
  return Boolean(draft) && new Set(saves.map(save => save.generation)).size === saves.length
    && saves.every(save => save.value && !save.borrowedManualScope && !save.borrowedRowText && save.generation <= editGeneration);
}
