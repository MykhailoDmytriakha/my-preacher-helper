/** @jest-environment node */
/**
 * BUG-20261213-long-offline-queue-reread-on-every-write. Every pause in typing without a network leaves one unsent Save. Its
 * words never change again, yet each letter typed afterwards wrote them all out anew, so a page stuttered after twenty
 * minutes of writing. A letter must cost the same however many Saves wait.
 */
import { DeviceWorld } from '@test-utils/deviceWorld';

import type { DocumentData, ResourceRef } from '@/data-engine/types';

const day = '2026-11-12T12:00:00.000Z';
const ref: ResourceRef = { collection: 'studyNotes', id: 'note' };
const opening: DocumentData = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Note', content: 'w'.repeat(4096), tags: [], scriptureRefs: [], isDraft: false };

it('writes out no more text for a letter after sixty unsent Saves than after three', async () => {
  const world = new DeviceWorld();
  try {
    await world.seed(ref, opening);
    const mac = await world.device('mac');
    const editor = await mac.open(ref);
    mac.goOffline();
    const type = (text: string) => mac.run(async () => {
      const shown = editor.getState().checkpoint;
      await editor.edit({ ...shown.draft!, content: `${shown.draft!.content}${text}` }, shown);
    });
    const pause = () => mac.run(() => editor.save());
    const letter = async () => {
      const stringify = JSON.stringify;
      let written = 0;
      const spy = jest.spyOn(JSON, 'stringify').mockImplementation(((...args: Parameters<typeof stringify>) => {
        const text = stringify(...args);
        // The model of the device's database copies rows by JSON, where a browser's own database does not.
        const asked = (new Error().stack ?? '').split('\n').slice(1).find(line => !line.includes('node_modules') && !line.includes('offlineTypingStaysLight'));
        if (!asked?.includes('deviceWorld/storage')) written += text?.length ?? 0;
        return text;
      }) as typeof stringify);
      try { await type('x'); } finally { spy.mockRestore(); }
      return written;
    };
    for (let i = 0; i < 3; i++) { await type(` word${i}`); await pause(); await world.settle(); }
    const few = await letter();
    for (let i = 3; i < 60; i++) { await type(` word${i}`); await pause(); await world.settle(); }
    const many = await letter();
    expect(many).toBeLessThan(few * 2);

    // The same words arrive as ever, each Save once and in order.
    await mac.goOnline();
    await world.settle();
    const words = Array.from({ length: 60 }, (_, i) => ` word${i}${i === 2 ? 'x' : ''}`).join('');
    expect((await world.snapshot(ref)).value!.content).toBe(`${opening.content}${words}`);
    expect(editor.getState().checkpoint.draft!.content).toBe(`${opening.content}${words}x`);
    expect(await world.questions()).toEqual([]);
  } finally { world.dispose(); }
});
