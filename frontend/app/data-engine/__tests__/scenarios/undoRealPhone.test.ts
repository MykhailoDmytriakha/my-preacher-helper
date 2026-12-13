/** @jest-environment node */
import { DeviceWorld, sermonRef, sermonValue } from '@test-utils/deviceWorld';

import { captureOutlinePointRemoval, restoreOutlinePoint } from '@/utils/outlinePointRemoval';
import { outlineWithoutPoint, placeScratchNotes } from '@/utils/scratchPlacement';
import { deleteSermonThought, patchSermonThought, replaceSermonOutline } from '@/utils/sermonThoughtEdits';

import type { DocumentData } from '@/data-engine/types';
import type { Sermon } from '@/models/models';

const asSermon = (value: DocumentData | null) => value as unknown as Sermon;
const asDocument = (value: Sermon) => value as unknown as DocumentData;
const seed = (): DocumentData => {
  const structure = { introduction: [], main: ['one', 'two', 'other'], conclusion: [], ambiguous: [] };
  return { ...sermonValue(), outline: { introduction: [], main: [{ id: 'start', text: 'Start' }, { id: 'hope', text: 'Hope' }], conclusion: [] },
    structure, thoughtsBySection: structure,
    thoughts: structure.main.map(id => ({ id, text: id, tags: ['main'], date: '2026-11-11', outlinePointId: id === 'other' ? 'hope' : 'start' })),
    scratch: [{ id: 'sketch', text: 'Note', createdAt: '2026-11-11T00:00:00.000Z', section: 'main', outlinePointId: 'start' }] };
};

describe('Undo from the structure page while the laptop missed the phone edit', () => {
  let world: DeviceWorld;
  afterEach(() => world?.dispose());
  it.each(['words', 'point', 'section', 'deleted', 'replacement', 'sketch'] as const)('restores the point without undoing a later change on a fresh phone — %s', async scenario => {
    world = new DeviceWorld();
    await world.seed(sermonRef, seed());
    const laptop = await world.device('laptop'), page = await laptop.open(sermonRef);
    const current = async () => asSermon((await world.snapshot(sermonRef)).value);
    const removal = captureOutlinePointRemoval(asSermon(page.getState().checkpoint.draft), 'start')!;
    await laptop.run(() => page.commit(doc => asDocument(replaceSermonOutline(asSermon(doc), outlineWithoutPoint(asSermon(doc).outline, 'start')))));
    await world.advance(900);
    expect((await current()).outline!.main.map(p => p.id)).toEqual(['hope']);
    laptop.goOffline();
    const phone = await world.device('phone'), editor = await phone.open(sermonRef);
    const shown = editor.getState().checkpoint, live = asSermon(shown.draft);
    expect(live.thoughts.find(t => t.id === 'one')?.outlinePointId ?? null).toBeNull();
    const time = phone.clock.capture('owner') ?? null;
    if (scenario === 'sketch') {
      const move = { ids: ['sketch'], place: { section: 'introduction' as const, pointId: null, subPointId: null }, beforeId: null, time };
      await phone.run(() => editor.commit(doc => ({ ...doc, scratch: placeScratchNotes(asSermon(doc).scratch!, move.ids, move.place) as unknown as DocumentData[] }),
        { kind: 'sermon-scratch-placement', move }));
    } else if (scenario === 'deleted' || scenario === 'replacement') {
      await phone.run(() => editor.commit(doc => asDocument(scenario === 'deleted'
        ? deleteSermonThought(asSermon(doc), 'one')
        : patchSermonThought(asSermon(doc), 'one', { text: 'Another thought', date: '2026-11-12' }))));
    } else {
      const next = patchSermonThought(live, 'one', scenario === 'words' ? { text: 'New words' }
        : scenario === 'point' ? { outlinePointId: 'hope' } : { tags: ['intro'] });
      await phone.run(async () => {
        await editor.edit(asDocument(next), shown, { field: scenario === 'words' ? 'thought-text' : 'thought-placement', rowIds: ['one'], time });
        await editor.save();
      });
    }
    await world.advance(500);
    const saved = await current();
    expect(await world.questions()).toEqual([]);
    const verifyPhone = (s: Sermon) => {
      const thought = s.thoughts.find(t => t.id === 'one');
      if (scenario === 'words') expect(thought?.text).toBe('New words');
      if (scenario === 'point') expect(thought?.outlinePointId).toBe('hope');
      if (scenario === 'section') {
        expect(s.structure!.introduction).toEqual(['one']);
        expect(thought?.outlinePointId ?? null).toBeNull();
      }
      if (scenario === 'deleted') expect(thought).toBeUndefined();
      if (scenario === 'replacement') {
        expect(thought?.date).toBe('2026-11-12');
        expect(thought?.outlinePointId ?? null).toBeNull();
      }
      if (scenario === 'sketch') {
        expect(s.scratch![0].section).toBe('introduction');
        expect(s.scratch![0].outlinePointId ?? null).toBeNull();
      }
    };
    verifyPhone(saved);
    await laptop.run(() => page.commit(doc => asDocument(restoreOutlinePoint(asSermon(doc), removal)!), {
      kind: 'sermon-plan-text', openings: {}, undoWords: removal.planText,
    }));
    await laptop.goOnline();
    await world.advance(800);
    const restored = await current();
    expect(await world.questions()).toEqual([]);
    verifyPhone(restored);
    expect(restored.outline!.main.map(p => p.id)).toEqual(['start', 'hope']);
    expect(restored.thoughts.find(t => t.id === 'two')?.outlinePointId).toBe('start');
    expect(restored.thoughts.find(t => t.id === 'other')?.outlinePointId).toBe('hope');
    if (scenario === 'words' || scenario === 'sketch') expect(restored.thoughts.find(t => t.id === 'one')?.outlinePointId).toBe('start');
    if (scenario !== 'sketch') expect(restored.scratch![0].outlinePointId).toBe('start');
    expect(restored.thoughtsBySection).toEqual(restored.structure);
  });
});
