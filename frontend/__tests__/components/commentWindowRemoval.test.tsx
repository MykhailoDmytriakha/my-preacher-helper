import { DeviceWorld, type WorldDevice } from '@test-utils/deviceWorld';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { CommentDialog } from '@/components/CommentDialog';
import { editorIdentity } from '@/data-engine/editorIdentity';
import { DataEngineProvider } from '@/data-engine/react.client';
import { watchedStore } from '@/utils/deviceStorage';

import type { CommandResult, DataCommand, DocumentData, ResourceRef } from '@/data-engine/types';

/*
 * A WRITTEN COMMENT'S WORDS LEFT ON THE DEVICE ARE A FROZEN WINDOW SESSION: the words and the version they were typed
 * over. In the reader he opens a written comment, types, and the page goes away before «Готово» (the tab is closed):
 * the words stay only as the device's copy. The comment changes on his other device. Back here he opens the comment's
 * window, presses «Восстановить» and «Готово». The window's existing check then decides as it would have in the
 * session the words were typed in: send, merge, or ask its question. Every history is driven by the person's actions
 * on the real window with the real engine and an in-process server; the stand counts this device's server commands.
 */

jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/studies.service', () => ({ NOTE_AGGREGATE: 'note' }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/MarkdownDisplay', () => ({ __esModule: true, default: ({ content }: { content: string }) => <div>{content}</div> }));
jest.mock('@/components/bible/useBookTexts', () => ({ useBookTexts: () => new Map() }));
const mockRealEditor = false;
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: (props: import('@/components/ui/RichMarkdownEditor').RichMarkdownEditorProps) => {
    if (mockRealEditor) {
      const { RichMarkdownEditor } = jest.requireActual('@/components/ui/RichMarkdownEditor');
      return <RichMarkdownEditor {...props} />;
    }
    const { value, onChange, ownedBy, editable = true } = props;
    return <textarea aria-label="editor" value={ownedBy?.live() ?? value} readOnly={!editable}
      onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />;
  },
}));

let mockBrowser: { engine: WorldDevice['engine']; dispose: () => void; editorId: (resource: ResourceRef, slot?: string) => string };
let world: DeviceWorld;
let laptop: WorldDevice;
let view: ReturnType<typeof render> | null = null;
let sends: jest.SpyInstance<Promise<CommandResult>, [DataCommand]>;

const commentRef = { collection: 'studyNotes', id: 'c1' };
const reference = { id: 'r', bible: 'rst' as const, book: 'Isaiah', chapter: 40, fromVerse: 31 };
const opening = 'Сила приходит в ожидании.';

const updates = () => sends.mock.calls.filter(([command]) => command.kind === 'update' && command.resource.id === 'c1').length;
const editor = () => screen.getByLabelText('editor') as HTMLTextAreaElement;

async function settle(ms = 0) {
  await act(async () => { if (ms) await world.advance(ms); else await world.settle(); });
}

/** Counts this device's server commands from now on (a reload gives the device a new transport). */
function countCommands() {
  const deliver = laptop.transport.send.bind(laptop.transport);
  sends = jest.spyOn(laptop.transport, 'send').mockImplementation(command => deliver(command));
}

/** The reader's window on the written comment, as the reader opens it; `placeRefusal` — the reader's paragraph rule. */
async function openComment(placeRefusal?: React.ComponentProps<typeof CommentDialog>['placeRefusal'],
  onChooseVerses?: React.ComponentProps<typeof CommentDialog>['onChooseVerses'],
  callbacks?: Pick<React.ComponentProps<typeof CommentDialog>, 'onClose' | 'onSaved' | 'onErased'>) {
  await act(async () => {
    view = laptop.run(() => render(
      <DataEngineProvider>
        <CommentDialog target={{ kind: 'edit', id: 'c1' }} place="Ис 40:31" onClose={jest.fn()} paragraphChoice={{ initial: false }}
          placeRefusal={placeRefusal} onChooseVerses={onChooseVerses} {...callbacks} />
      </DataEngineProvider>,
    ));
    await world.settle();
  });
  await settle(300);
}

async function start() {
  localStorage.clear();
  globalThis.Headers = class {
    constructor(private values: Record<string, string> = {}) {}
    get(key: string) { return this.values[key] ?? null; }
  } as unknown as typeof Headers;
  world = new DeviceWorld();
  jest.useFakeTimers({ now: world.now, doNotFake: ['queueMicrotask'] });
  await world.seed(commentRef, { userId: 'owner', type: 'comment', title: '', content: opening, scriptureRefs: [reference], tags: [],
    isDraft: false, createdAt: '2026-11-12', updatedAt: '2026-11-12' } as DocumentData);
  laptop = await world.device('laptop');
  jest.mocked(watchedStore).mockImplementation(database => laptop.storage.store(database));
  mockBrowser = { engine: laptop.engine, dispose: () => undefined,
    editorId: (resource: ResourceRef, slot = 'default') => editorIdentity('laptop', resource, slot, world.id('opening')) };
  countCommands();
}

/** He opens the comment's window again, sees «Текст с прошлого раза», presses «Восстановить», then «Готово». */
afterEach(() => { view?.unmount(); view = null; world?.dispose(); jest.restoreAllMocks(); });

/**
 * The comment is deleted on the other device while its window is open with typed words. The window keeps the words under the «deleted»
 * status; «Done» sends nothing and says nothing untrue (it does not close as if saved).
 */
it.each([[100], [1600]])('keeps the typed words in the window when the comment is deleted (typed %i ms before), and «Done» sends nothing', async wait => {
  await start();
  await openComment();
  fireEvent.change(editor(), { target: { value: 'My comment words B' } });
  await settle(wait);
  const phone = await world.device('phone');
  await phone.open(commentRef);
  await phone.remove(commentRef);
  await act(async () => { await laptop.run(() => laptop.engine.refreshCollection('studyNotes')); await world.settle(); });
  for (const ms of [0, 1600, 2000, 5000]) await settle(ms);
  expect(document.body.textContent).toContain('dataSync.phase.deleted');
  expect(editor()).toHaveValue('My comment words B');
  const before = updates();
  fireEvent.click(screen.getByRole('button', { name: 'common.done' }));
  for (const ms of [0, 1000, 5000]) await settle(ms);
  expect(updates()).toBe(before);
  expect(editor()).toHaveValue('My comment words B');
  expect((await world.snapshot(commentRef)).value).toBeNull();
});
