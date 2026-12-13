/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

/**
 * While a question about a plain field is open, another device saves again. The question follows the newest saved words,
 * so «Keep my changes» never writes over words nobody was shown.
 */
const day = '2026-11-12T12:00:00.000Z';
const ref: ResourceRef = { collection: 'studyNotes', id: 'mine' };
const note: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', content: 'Opening', tags: [], scriptureRefs: [], isDraft: false };
let world: DeviceWorld;
afterEach(() => world?.dispose());

async function start(field: 'title' | 'content', ownSaves = 2) {
  world = new DeviceWorld();
  await world.seed(ref, note);
  const mac = await world.device('mac'), phone = await world.device('phone');
  const editor = await mac.open(ref), other = await phone.open(ref);
  const write = (device: typeof mac, view: typeof editor, words: string) => device.run(async () => {
    const shown = view.getState().checkpoint;
    await view.edit({ ...shown.draft!, [field]: words }, shown);
    await view.save();
    await world.settle();
  });
  mac.goOffline();
  if (ownSaves > 1) await write(mac, editor, 'Words A');
  await write(mac, editor, 'Words B');
  await write(phone, other, 'Words P');
  await mac.goOnline();
  await world.settle();
  const compared = () => {
    const { conflicts, remoteCandidate, draft } = editor.getState().checkpoint;
    return { saved: conflicts.map(item => (item.theirs as { value?: unknown }).value),
      remote: remoteCandidate?.value?.[field], draft: draft?.[field] };
  };
  const stored = async () => (await world.snapshot(ref)).value![field];
  return { mac, phone, editor, other, write, compared, stored };
}

describe.each(['title', 'content'] as const)('note %s', field => {
  it('compares with the newer saved words, and Keep keeps mine', async () => {
    const { mac, phone, editor, other, write, compared, stored } = await start(field);
    expect(compared()).toMatchObject({ saved: ['Words P'], draft: 'Words B' });
    await write(phone, other, 'Words Q');
    await mac.refresh(ref);
    expect(compared()).toMatchObject({ saved: ['Words Q'], remote: 'Words Q', draft: 'Words B' });
    await mac.run(() => editor.keepLocal(undefined, editor.getState().checkpoint));
    if (mac.shown(ref).status.canSave) await mac.save(ref);
    await world.settle();
    expect(await stored()).toBe('Words B');
    expect(await world.questions()).toEqual([]);
  });

  it('keeps my words whatever is answered when the newer saved words are the same', async () => {
    const { mac, phone, editor, other, write, compared, stored } = await start(field, 1);
    await write(phone, other, 'Words B');
    await mac.refresh(ref);
    expect(compared()).toMatchObject({ draft: 'Words B' });
    await mac.run(() => editor.keepLocal(undefined, editor.getState().checkpoint));
    if (mac.shown(ref).status.canSave) await mac.save(ref);
    await world.settle();
    expect(await stored()).toBe('Words B');
    expect(await world.questions()).toEqual([]);
  });

  it('keeps asking, now against the opening words, when the other device returned to them', async () => {
    const { mac, phone, editor, other, write, compared, stored } = await start(field);
    await write(phone, other, 'Opening');
    await mac.refresh(ref);
    expect(compared()).toMatchObject({ saved: ['Opening'], draft: 'Words B' });
    expect(mac.shown(ref).status.canKeepLocal).toBe(true);
    await mac.run(() => editor.keepLocal(undefined, editor.getState().checkpoint));
    if (mac.shown(ref).status.canSave) await mac.save(ref);
    await world.settle();
    expect(await stored()).toBe('Words B');
  });

  it('refuses a Keep that was shown for the older saved words', async () => {
    const { mac, phone, editor, other, write, stored } = await start(field);
    const shown = editor.getState().checkpoint;
    await write(phone, other, 'Words Q');
    await mac.refresh(ref);
    await mac.run(() => editor.keepLocal(undefined, shown)).catch(error => expect(error).toMatchObject({ code: 'decision-changed' }));
    await world.settle();
    expect(await stored()).toBe('Words Q');
  });
});
