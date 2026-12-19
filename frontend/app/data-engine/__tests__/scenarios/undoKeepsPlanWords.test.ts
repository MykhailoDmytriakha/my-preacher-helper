/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue, type WorldDevice } from '@test-utils/deviceWorld';

import { planCellOpening } from '@/data-engine/sermonPlanCellSession';
import { captureOutlinePlanChange, captureOutlinePointRemoval, restoreOutlinePlanChange, restoreOutlinePoint, type OutlinePlanChange, type RemovedOutlinePoint } from '@/utils/outlinePointRemoval';
import { outlineWithoutPoint } from '@/utils/scratchPlacement';
import { replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData, EditorCommitAction, Json } from '@/data-engine/types';
import type { Sermon, SermonOutline } from '@/models/models';

/**
 * A POINT OF THE PLAN IS REMOVED WITHOUT THE NETWORK AND BROUGHT BACK WITH «UNDO», AND THE SERMON IS EDITED ON. The words of the point and of its
 * sub-points stay on the screen and on the server, and the next edit of the sermon does not take them away. The same for the whole plan cleared at once.
 */
type Act = 'another field' | 'removes' | 'brings back' | 'clears the plan' | 'brings the plan back' | 'reload' | ['mac' | 'phone', 'a' | 'b' | 'b1', string, 'unsaved'?];
const outline = { introduction: [], main: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B', subPoints: [{ id: 'b1', text: 'B1', position: 1000 }] }], conclusion: [] } as SermonOutline;
const empty: SermonOutline = { introduction: [], main: [], conclusion: [] }, plan = { a: 'A0', b: 'B0', b1: 'Under B' };
let world: DeviceWorld;
afterEach(() => { world.dispose(); });

// A device without a clock gives an edit no moment, and an older page did not even say so.
describe.each(['a clock', 'no clock', 'an older page'])('with %s', moment => it.each<[string, Act[], Partial<typeof plan>]>([
  ['nothing is edited after it', ['removes', 'brings back'], {}],
  ['another field is edited after it', ['removes', 'brings back', 'another field'], {}],
  ['two more edits follow it', ['removes', 'brings back', 'another field', 'another field'], {}],
  ['the text of another point is edited after it', ['removes', 'brings back', ['mac', 'a', 'A1']], { a: 'A1' }],
  ['its own text is edited after it', ['removes', 'brings back', ['mac', 'b', 'B1'], 'another field'], { b: 'B1' }],
  ['its own text is changed and then typed back as it was', ['removes', 'brings back', ['mac', 'b', 'B1'], ['mac', 'b', 'B0'], 'another field'], {}],
  ['the same, and the page is reloaded', ['removes', 'brings back', ['mac', 'b', 'B1'], ['mac', 'b', 'B0'], 'another field', 'reload'], {}],
  ['its own text is emptied after it', ['removes', 'brings back', ['mac', 'b', ''], 'another field'], { b: '' }],
  ['its own text is changed and then emptied', ['removes', 'brings back', ['mac', 'b', 'B1'], ['mac', 'b', ''], 'another field'], { b: '' }],
  ['another field is saved before its own text', ['removes', 'brings back', 'another field', ['mac', 'b', 'B1']], { b: 'B1' }],
  ['two other fields are saved before the text of its sub-point', ['removes', 'brings back', 'another field', 'another field', ['mac', 'b1', 'X1'], 'another field'], { b1: 'X1' }],
  ['its own text waits unsaved while the rest is delivered', ['removes', 'brings back', ['mac', 'b', 'B1', 'unsaved']], { b: 'B1' }],
  ['removed and brought back twice, and written each time', ['removes', 'brings back', ['mac', 'b', 'B1'], ['mac', 'b1', 'X1'], 'removes', 'brings back', ['mac', 'b', 'B2'], ['mac', 'b1', 'X2'], 'another field'], { b: 'B2', b1: 'X2' }],
  ['removed and brought back twice', ['removes', 'brings back', 'another field', 'removes', 'brings back', 'another field'], {}],
  ['the whole plan is cleared and brought back', ['clears the plan', 'brings the plan back', 'another field'], {}],
  ['the page is reloaded between the two', ['removes', 'reload', 'brings back', 'another field'], {}],
  ['the page is reloaded after them', ['removes', 'brings back', 'another field', 'reload'], {}],
  ['the phone writes in the cell between the two', ['removes', ['phone', 'b', 'From the phone'], 'brings back', 'another field'], { b: 'From the phone' }],
])('keeps the words of a removed point that came back: %s', async (_name, acts, changed) => {
  world = new DeviceWorld();
  await world.seed(sermonRef, { ...sermonValue(), outline: outline as unknown as Json, planText: plan });
  const mac = await world.device('mac'), phone = await world.device('phone'), expected = { ...plan, ...changed };
  for (const device of [mac, phone]) await device.open(sermonRef);
  if (moment === 'no clock') for (const device of [mac, phone]) jest.spyOn(device.clock, 'capture').mockReturnValue(undefined);
  const shown = (device: WorldDevice) => device.shown(sermonRef).draft as unknown as Sermon;
  const commit = (next: (sermon: Sermon) => Sermon, action?: EditorCommitAction) => mac.run(() =>
    mac.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!.commit(sermon => next(sermon as unknown as Sermon) as unknown as DocumentData, action));
  const undo = (next: (sermon: Sermon) => Sermon | undefined, points: readonly RemovedOutlinePoint[]) => commit(sermon => next(sermon) ?? sermon,
    { kind: 'sermon-plan-text', openings: {}, undoWords: Object.fromEntries(points.flatMap(point => Object.entries(point.planText))) });
  let point: RemovedOutlinePoint, cleared: OutlinePlanChange;
  const play = async (act: Act) => {
    if (act === 'another field') await commit(sermon => ({ ...sermon, verse: `Verse at ${world.now}` }), { kind: 'document-metadata', time: mac.clock.capture('owner') ?? null });
    else if (act === 'removes') {
      point = captureOutlinePointRemoval(shown(mac), 'b')!;
      await commit(sermon => replaceSermonOutline(sermon, outlineWithoutPoint(sermon.outline, 'b')));
    } else if (act === 'brings back') await undo(sermon => restoreOutlinePoint(sermon, point), [point]);
    else if (act === 'clears the plan') {
      cleared = captureOutlinePlanChange(shown(mac), empty);
      await commit(sermon => replaceSermonOutline(sermon, empty));
    } else if (act === 'brings the plan back') await undo(sermon => restoreOutlinePlanChange(sermon, cleared), cleared.removed);
    else if (act === 'reload') { await mac.reload(); await mac.open(sermonRef); }
    else {
      const [name, cell, text, unsaved] = act, device = name === 'mac' ? mac : phone, editor = device.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!;
      await device.run(async () => {
        await editor.editPlanCell(planCellOpening(editor.getState().checkpoint, cell, shown(device).planText![cell])!, text, undefined, undefined,
          moment === 'an older page' ? undefined : device.clock.capture('owner') ?? null);
        if (!unsaved) await editor.savePlanCells([cell]);
      });
    }
    await world.settle();
    await world.advance(65_000);
  };
  // A field saved and accepted first: the device then holds a version of its own, and not the one it opened.
  await play('another field');
  mac.goOffline();
  for (const act of acts) await play(act);
  await mac.goOnline();
  await mac.refresh(sermonRef);
  const waiting = acts.flatMap(act => Array.isArray(act) && act[3] ? [act[1]] : []);
  expect({ screen: shown(mac).planText, questions: await world.questions() }).toEqual({ screen: expected, questions: [] });
  if (waiting.length) await mac.run(() => mac.editors.get(`${sermonRef.collection}/${sermonRef.id}`)!.savePlanCells(waiting));
  await world.settle();
  const stored = async () => (await world.snapshot(sermonRef)).value!.planText, first = await stored(), screen = shown(mac).planText;
  await play('another field');
  expect({ stored: first, screen, storedAfterTheNextEdit: await stored(), questions: await world.questions() })
    .toEqual({ stored: expected, screen: expected, storedAfterTheNextEdit: expected, questions: [] });
  expect((await world.snapshot(sermonRef)).value!.outline).toEqual(outline);
}));
