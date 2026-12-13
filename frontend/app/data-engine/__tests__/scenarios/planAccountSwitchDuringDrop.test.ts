/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';
import { DeviceStorage } from '@test-utils/deviceWorld/storage';

import { movePoint, placeNestedPoint, placeOutlineSubpoint, placePromotedSubpoint } from '@/utils/outlineDnd';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import { createIndexedDbCheckpoints } from '../../checkpoint.client';
import { createIndexedDbCommitStore } from '../../commits.client';
import { retirableEditorIdentity } from '../../editorIdentity';
import { captureOutlinePointPlacement } from '../../outlinePointPlacement';
import { captureOutlineSubpointMove } from '../../outlineSubpointMove';

import type { DocumentData } from '../../types';
import type { Sermon, SermonOutline } from '@/models/models';

const before: SermonOutline = {
  introduction: [{ id: 'root', text: 'My words', subPoints: [{ id: 'child', text: 'Child words', position: 1000 }] }],
  main: [{ id: 'other', text: 'Other words' }], conclusion: [],
};
const gap = { parentId: 'other', previous: null, next: null };
const plans = {
  point: movePoint(before, 'root', 'conclusion', 0),
  subpoint: placeOutlineSubpoint(before, 'child', gap)!,
  nest: placeNestedPoint(before, 'root', gap)!,
  promote: placePromotedSubpoint(before, 'child', { section: 'conclusion', previous: null, next: null })!,
};
const drops = (Object.keys(plans) as (keyof typeof plans)[]).flatMap(kind => [true, false].map(refuse => ({ kind, refuse })));

it.each(drops)('switches account during a $kind drop (device refused: $refuse)', async ({ kind, refuse }) => {
  const world = new DeviceWorld();
  const after = plans[kind];
  const expected = refuse ? before : after;
  const signed = kind === 'point' || kind === 'subpoint';
  const editorId = retirableEditorIdentity('tab', sermonRef, 'default', 'first');
  let interrupt: ((tx: IDBTransaction) => void) | undefined;
  const open = DeviceStorage.prototype.store;
  const mock = jest.spyOn(DeviceStorage.prototype, 'store').mockImplementation(function (this: DeviceStorage, name) {
    const use = open.call(this, name);
    return (mode, run) => use(mode, store => {
      const put = store.put.bind(store);
      store.put = (row, key) => {
        if (Array.isArray(key) && key[0] === (signed ? 'request' : 'checkpoint')) interrupt?.(store.transaction);
        return put(row, key);
      };
      return run(store);
    });
  });
  try {
    const sections = { introduction: ['idea'], main: [], conclusion: [], ambiguous: [] };
    const seed = { ...sermonValue(), outline: before as unknown as DocumentData, structure: sections, thoughtsBySection: sections,
      thoughts: [{ id: 'idea', date: '2026-12-12', text: 'My attached words', tags: [], outlinePointId: 'root', subPointId: 'child' }] };
    await world.seed(sermonRef, seed);
    const device = await world.device('mac', 0, { recoveryPresence: { hold: () => () => {}, held: async () => false } });
    const { engine } = device;
    await device.run(async () => {
      const editor = await engine.openEditor(sermonRef, editorId, { autoSaveOnResume: true });
      await world.settle();
      device.goOffline();
      interrupt = tx => {
        interrupt = undefined;
        if (refuse) {
          void Promise.resolve().then(() => engine.setOwner('another'));
          throw new Error('disk full');
        }
        // IndexedDB has committed. The application has not yet received that result.
        const complete = tx.oncomplete!;
        tx.oncomplete = event => { engine.setOwner('another'); complete.call(tx, event); };
      };
      const { generation, revision } = editor.getState().checkpoint.confirmed.metadata!;
      const time = device.clock.capture('owner') ?? null;
      const update = (value: DocumentData | null) => replaceSermonOutline(value as unknown as Sermon, after) as unknown as DocumentData;
      const write = kind === 'point' ? editor.commit(update, { kind: 'outline-point-placement', storeBeforeShowing: true,
        move: captureOutlinePointPlacement(before, after, 'root', generation, revision, time)! })
        : kind === 'subpoint' ? editor.commit(update, { kind: 'outline-subpoint-placement', storeBeforeShowing: true,
          move: captureOutlineSubpointMove(before, after, 'child', revision, time)! })
          : editor.storeStructureEdit!(update);
      const result = await write.then(() => 'stored', (error: Error) => error.message);
      await world.settle();
      expect(interrupt).toBeUndefined();
      expect(engine.getPending()).toEqual([]);
      expect(await createIndexedDbCommitStore().list('another')).toEqual([]);
      expect(await createIndexedDbCheckpoints().read('another', editorId)).toBeUndefined();
      engine.setOwner('owner');
      await world.settle();
      const returned = await engine.openEditor(sermonRef, retirableEditorIdentity('tab', sermonRef, 'default', 'return'), { autoSaveOnResume: true });
      if (signed || refuse) expect(returned.getState().checkpoint.draft?.outline).toEqual(expected);
      else expect((await engine.listRecoverable(sermonRef)).map(copy => copy.record.checkpoint.draft?.outline)).toContainEqual(after);
      await device.goOnline();
      await world.settle();
      await engine.retry(sermonRef);
      await world.settle();
      const saved = (await world.snapshot(sermonRef)).value;
      expect(saved?.outline).toEqual(expected);
      expect(saved?.thoughts).toEqual(replaceSermonOutline(seed as unknown as Sermon, expected).thoughts);
      expect(returned.getState().checkpoint.draft?.outline).toEqual(expected);
      expect(result).toBe(refuse ? 'disk full' : 'stored');
    });
  } finally { mock.mockRestore(); world.dispose(); }
});
