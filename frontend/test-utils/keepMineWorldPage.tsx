import { DeviceWorld, TabPresence, type WorldDevice } from '@test-utils/deviceWorld';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { createIndexedDbCheckpoints } from '@/data-engine/checkpoint.client';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { DataEngineProvider } from '@/data-engine/react.client';
import { watchedStore } from '@/utils/deviceStorage';

import type { RowFieldStamp } from '@/data-engine/rowFieldAutosave';
import type { DocumentData, ResourceRef } from '@/data-engine/types';
import type { ReactElement } from 'react';

/**
 * A real page of the app on one device of a `DeviceWorld`: the real engine, an in-process server, and a second device
 * (the phone) that saves through the same server. The page's own timers run on the world's fake clock.
 */
export interface PageStand {
  world: DeviceWorld;
  laptop: WorldDevice;
  phone: WorldDevice;
  resource: ResourceRef;
  /** Settle the world, optionally moving the fake clock forward first (an autosave pause is 1600). */
  settle(ms?: number): Promise<void>;
  /** The other device saves `change` over the stored document and the laptop is told, as it would be online. */
  phoneSaves(change: (value: DocumentData) => DocumentData, stamp?: { field: RowFieldStamp['field']; rowId: string }): Promise<void>;
  unmount(): void;
  /** The page is loaded again: a new engine over the same device storage. */
  reload(): Promise<void>;
  /** The document as it was before anybody edited it. */
  opening: DocumentData;
  dispose(): void;
}

export async function startPageStand(options: {
  resource: ResourceRef;
  value: DocumentData;
  setBrowser: (browser: { engine: WorldDevice['engine']; dispose: () => void; editorId: (resource: ResourceRef, slot?: string) => string }) => void;
  page: () => ReactElement;
}): Promise<PageStand> {
  localStorage.clear();
  globalThis.Headers = class {
    constructor(private values: Record<string, string> = {}) {}
    get(key: string) { return this.values[key] ?? null; }
  } as unknown as typeof Headers;
  const world = new DeviceWorld();
  jest.useFakeTimers({ now: world.now, doNotFake: ['queueMicrotask'] });
  await world.seed(options.resource, options.value);
  const laptop = await world.device('laptop', 0, { recoveryPresence: new TabPresence().tab() });
  const phone = await world.device('phone');
  // The laptop's page runs outside any device context; the phone's own calls run inside theirs.
  const worldStore = jest.mocked(watchedStore).getMockImplementation()!;
  jest.mocked(watchedStore).mockImplementation((...args: Parameters<typeof watchedStore>) => { try { return worldStore(...args); } catch { return laptop.storage.store(args[0]); } });
  const showEngine = () => options.setBrowser({ engine: laptop.engine, dispose: () => undefined,
    editorId: (resource, slot = 'default') => editorIdentity('laptop', resource, slot, world.id('opening')) });
  showEngine();
  const settle = async (ms = 0) => {
    await act(async () => { await world.settle(); });
    // Only now has React armed the timers of what was just typed. A clock moved before that leaves the pause without its autosave.
    if (ms) await act(async () => { await world.advance(ms); });
  };
  let view: ReturnType<typeof render> | null = null;
  const show = async () => {
    await act(async () => {
      view = laptop.run(() => render(<DataEngineProvider>{options.page()}</DataEngineProvider>));
      await world.settle();
    });
    await settle(300);
  };
  await show();
  return {
    world, laptop, phone, resource: options.resource, opening: options.value, settle,
    async reload() {
      view?.unmount();
      await laptop.reload();
      showEngine();
      await show();
    },
    async phoneSaves(change, stamp) {
      const editor = phone.editors.get(`${options.resource.collection}/${options.resource.id}`) ?? await phone.open(options.resource);
      await phone.run(async () => {
        const shown = editor.getState().checkpoint;
        await editor.edit(change(JSON.parse(JSON.stringify(shown.draft!))), shown, stamp && { ...stamp, time: null } as RowFieldStamp);
        await editor.save();
      });
      await world.settle();
      if (laptop.online) await act(async () => { await laptop.refresh(options.resource); });
      await settle();
    },
    unmount() { view?.unmount(); view = null; },
    dispose() { view?.unmount(); world.dispose(); jest.restoreAllMocks(); },
  };
}

/** The delivery journal shows only the first prepared request. Count the Saves still on the actual page instead. */
export async function waitingPageSaves({ laptop, resource }: PageStand) {
  const copies = await laptop.run(() => createIndexedDbCheckpoints().listRecoverable('owner', resource));
  return copies.flatMap(({ record }) => Object.keys(record.checkpoint.pending));
}

export { fireEvent, screen };
