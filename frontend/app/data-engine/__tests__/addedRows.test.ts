import { request } from '@test-utils/checkpointFixtures';

import { addedRowsOf, nameAddedRows } from '../addedRows';
import { councilTopicTextId } from '../councilTopicTextAction';

import type { CommitRequest } from '../commits';
import type { CommandResult, DataCommand, DocumentData, EngineMetadata } from '../types';

const resource = { collection: 'councils', id: 'council' };
const topics = (...ids: string[]): DocumentData => ({ topics: ids.map(id => ({ id, title: id, questions: [{ id: `${id}-question`, question: '' }] })) });
const prepared = (id: string, before: DocumentData | null, after: DocumentData, rest: Partial<CommitRequest> = {}): CommitRequest =>
  ({ ...request(id), working: { resource, value: before, metadata: null }, intended: after, ...rest });
const version = (revision: number, operationId: string): EngineMetadata => ({ protocol: 1, generation: 'made', revision, deleted: false, operationId });
const answered = (saved: CommitRequest, head: EngineMetadata, committed?: EngineMetadata): CommitRequest => ({ ...saved, state: 'acknowledged', sequence: 1, command: null,
  result: { kind: 'acknowledged', operationId: saved.id, snapshot: { resource, value: saved.intended, metadata: head }, ...(committed && { committed }) } as CommandResult });

describe('rows added by a queued Save', () => {
  const addition = prepared('add', topics('old'), topics('old', 'new'));
  const own = { ...addition, addedRows: addedRowsOf(addition, undefined) };
  const next = prepared('next', topics('old', 'new'), topics('old', 'new'));

  it('waits for the revision of the Save that adds them and carries it through the queue', () => {
    expect(own.addedRows).toEqual({ new: null, 'new-question': null });
    const first = addedRowsOf(next, answered(own, version(4, 'add')));
    expect(first).toEqual({ new: 4, 'new-question': 4 });
    expect(addedRowsOf(prepared('later', topics('old', 'new'), topics('old', 'new')), answered({ ...next, addedRows: first }, version(7, 'next')))).toEqual(first);
  });

  it('takes the revision of its own Save when the answer already shows a later one, and none when that is unknown', () => {
    expect(addedRowsOf(next, answered(own, version(6, 'phone'), version(4, 'add')))).toMatchObject({ new: 4 });
    expect(addedRowsOf(next, answered(own, version(6, 'phone')))).toBeUndefined();
    expect(addedRowsOf(next, { ...answered(own, version(6, 'add')), sequence: 2 })).toBeUndefined();
  });

  it('leaves the rows of a new document to its first version', () => {
    expect(addedRowsOf(prepared('create', null, topics('old')), undefined)).toBeUndefined();
  });

  it('names that revision for an edit of the row and of the words inside it, and never an older one', () => {
    const text = (topic: string) => councilTopicTextId(topic, `${topic}-question`, 'question');
    const stamp = (rowId: string, observedRevision: number) => ({ rowId, rowCreatedAt: rowId, observedRevision, time: null });
    const command = { protocol: 1, kind: 'update', owner: 'owner', operationId: 'next', resource, generation: 'made', dependsOn: [], changes: [],
      councilTopicTextActions: [stamp(text('new'), 1), stamp(text('old'), 1)],
      councilTopicKindActions: { kind: { ...stamp('new', 1), before: 'decision', after: 'info' } },
      councilTopicTitleActions: [{ ...stamp('new', 5), before: 'a', after: 'b' }] } as unknown as DataCommand;
    expect(nameAddedRows(command, { new: 4, 'new-question': 4 })).toEqual({ ...command,
      councilTopicTextActions: [stamp(text('new'), 4), stamp(text('old'), 1)],
      councilTopicKindActions: { kind: { ...stamp('new', 4), before: 'decision', after: 'info' } } });
    expect(nameAddedRows(command, undefined)).toBe(command);
    expect(nameAddedRows(command, { other: 4 })).toBe(command);
    // A different row can have a literal id equal to the field name of the edited question.
    expect(nameAddedRows(command, { question: 4 })).toBe(command);
    expect(nameAddedRows(command, { 'new-question': 4, question: 7 })).toMatchObject({
      councilTopicTextActions: [stamp(text('new'), 4), stamp(text('old'), 1)],
    });
  });
});
