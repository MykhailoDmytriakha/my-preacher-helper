import { councilTextRowIds } from './councilTopicTextAction';
import { equalValues, object } from './fieldValues';
import { PLAN_CELL_POLICY } from './planCellAction';

import type { CommitRequest } from './commits';
import type { CommandResult, DataCommand } from './types';

/** Rows this queue added, by id: the revision at which each was saved, or null while its own command is on the way. */
export type AddedRows = Readonly<Record<string, number | null>>;

function rowIds(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const row of value) {
    if (object(row) && typeof row.id === 'string') found.add(row.id);
    rowIds(row, found);
  } else if (object(value)) for (const child of Object.values(value)) if (typeof child === 'object') rowIds(child, found);
  return found;
}

const savedRevision = ({ result, sequence }: CommitRequest): number | undefined => {
  if (result?.kind !== 'acknowledged' || sequence !== 1) return;
  const head = (result as Extract<CommandResult, { kind: 'acknowledged' }>).snapshot.metadata;
  return result.committed?.revision ?? (head?.operationId === result.operationId ? head?.revision : undefined);
};

/** What a prepared request knows about the rows of its queue: those its predecessors added and those it adds itself. */
export function addedRowsOf(request: CommitRequest, predecessor: CommitRequest | undefined): AddedRows | undefined {
  const revision = predecessor && savedRevision(predecessor);
  const earlier = Object.entries(predecessor?.addedRows ?? {}).flatMap(([id, born]) => {
    const saved = born ?? revision;
    return saved === undefined ? [] : [[id, saved] as const];
  });
  // Every row of a new document has its first version. An edit of it can name no earlier one.
  const { working, intended } = request, opening = working.value && intended && rowIds(working.value);
  const added = opening ? [...rowIds(intended)].filter(id => !opening.has(id)).map(id => [id, null] as const) : [];
  return earlier.length || added.length ? Object.fromEntries([...earlier, ...added]) : undefined;
}

/**
 * THE VERSION OF A ROW THE PERSON SAW CANNOT BE OLDER THAN THE ROW. A row added by a Save that was still queued had no
 * version when the person went on editing it, so the edit named the one before the row existed, and the server could not
 * tell that nobody had touched the row in between. The edit names the revision at which the row was saved.
 *
 * The text of a point of the plan is not such a row. «Undo» puts the point back, and its text is older than that: another device can have written in it
 * meanwhile.
 */
export function nameAddedRows(command: DataCommand, added: AddedRows | undefined): DataCommand {
  if (!added || command.kind !== 'update') return command;
  const lift = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(lift);
    if (!object(value)) return value;
    const { rowId, observedRevision } = value as Record<string, unknown>;
    if (typeof observedRevision !== 'number') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, lift(item)]));
    const born = typeof rowId === 'string' ? bornAt(rowId, added) : undefined;
    return born && observedRevision < born ? { ...value, observedRevision: born } : value;
  };
  const actions = Object.entries(command).filter(([key]) => /Actions?$/.test(key) && key !== PLAN_CELL_POLICY.actions).map(([key, value]) => [key, lift(value)] as const);
  return actions.some(([key, value]) => !equalValues(value, Reflect.get(command, key))) ? { ...command, ...Object.fromEntries(actions) } as DataCommand : command;
}

/** The words of a question or an option are addressed together with their section. They are as young as the youngest part. */
function bornAt(rowId: string, added: AddedRows): number | undefined {
  const parts = rowId.startsWith('[') && councilTextRowIds(rowId);
  const rows = parts || [rowId];
  const born = rows.map(id => Object.hasOwn(added, id) ? added[id] : null);
  return Math.max(...born.map(revision => revision ?? 0)) || undefined;
}
