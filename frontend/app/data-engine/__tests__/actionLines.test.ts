import { actionEditorIdentity, editorIdentity } from '../editorIdentity';
import { markActionLines } from '../recovery.client';

import type { RecoveryCheckpoint } from '../controller';
import type { DocumentData, ResourceRef } from '../types';

const resource: ResourceRef = { collection: 'prayerRequests', id: 'prayer' };
const action = (name: string) => actionEditorIdentity('tab', resource, name, 'update');

/** A copy left by one list action: the waiting Saves it knows, in order, and the words after the last of them. */
function copy(editorId: string, saves: readonly string[], { draft = { title: saves.join('+') } as DocumentData, asked = 'title', ...source }: Partial<RecoveryCheckpoint> & { draft?: DocumentData; asked?: string } = {}): RecoveryCheckpoint {
  const pending = Object.fromEntries(saves.map((id, index) => [id, { generation: index + 1, value: { title: saves.slice(0, index + 1).join('+') } }]));
  return { id: editorId, answer: 'conflict', ...source, record: { owner: 'owner', editorId, prepared: null, unfinalized: [], checkpoint: {
    confirmed: { resource, value: {}, metadata: null }, draft, pending, conflicts: [{ path: [asked] }], editGeneration: saves.length } } } as unknown as RecoveryCheckpoint;
}
const marks = (records: RecoveryCheckpoint[]) => markActionLines(records).map(({ actionLineEditorId }) => actionLineEditorId);

describe('actions from a list made one after another', () => {
  it('are one line, held by the copy of the last one, in whatever order the storage lists them', () => {
    const last = action('three');
    expect(marks([copy(action('two'), ['a', 'b']), copy(last, ['a', 'b', 'c']), copy(action('one'), ['a'])])).toEqual([last, last, last]);
  });

  it.each<[string, RecoveryCheckpoint[]]>([
    ['two drafts that do not know each other', [copy(action('one'), ['a']), copy(action('two'), ['b'])]],
    ['two branches after a common step', [copy(action('one'), ['a', 'b']), copy(action('two'), ['a', 'c'])]],
    ['two copies of the same step', [copy(action('one'), ['a']), copy(action('two'), ['a'])]],
    ['a copy with words beyond its own Save', [copy(action('one'), ['a'], { draft: { title: 'typed and never saved' } }), copy(action('two'), ['a', 'b'])]],
    ['questions about different fields', [copy(action('one'), ['a']), copy(action('two'), ['a', 'b'], { asked: 'description' })]],
    ['a refusal', [copy(action('one'), ['a'], { answer: 'refused' }), copy(action('two'), ['a', 'b'])]],
    ['the draft of a page', [copy(editorIdentity('tab', resource, 'default', 'editor'), ['a']), copy(action('two'), ['a', 'b'])]],
    ['a single copy', [copy(action('one'), ['a'])]],
  ])('leaves %s as it is', (_name, records) => {
    expect(marks(records)).toEqual(records.map(() => undefined));
  });
});
