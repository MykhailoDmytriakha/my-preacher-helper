import { createHash } from 'node:crypto';
import { TextEncoder } from 'node:util';

import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import { TestProviders } from '@test-utils/test-providers';
import { act, cleanup, render } from '@testing-library/react';
import { toast } from 'sonner';

import ManualConspectusPage from '@/(pages)/(private)/sermons/[id]/plan/manual/page';
import PlanPage from '@/(pages)/(private)/sermons/[id]/plan/page';
import { useEngineStructureWriter } from '@/(pages)/(private)/sermons/[id]/structure/useEngineStructureWriter';
import { actionClock } from '@/data-engine/actionClock.client';
import { DataDocumentProvider, DataEngineProvider } from '@/data-engine/react.client';
import { planCellOpening } from '@/data-engine/sermonPlanCellSession';
import { captureOutlinePointRemoval } from '@/utils/outlinePointRemoval';
import { outlineWithoutPoint } from '@/utils/scratchPlacement';
import '@testing-library/jest-dom';

import { mountedEditor } from '@test-utils/richMarkdownHistory';

import type { Sermon } from '@/models/models';
import type { ReactNode } from 'react';

let mockBrowser: unknown;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
// The stored document with its bookkeeping, as the page's own listener has it: when each saved text was written is there.
jest.mock('@/data-engine/source.client', () => ({ ...jest.requireActual('@/data-engine/source.client'),
  readStoredDocument: async ({ collection, id }: { collection: string; id: string }) => stand.world.server.documents.get(`${collection}/${id}`) }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon-x' }));
jest.mock('@/hooks/useSermonNoteLinks', () => ({ useSourceNotes: () => ({ notes: [], missingIds: [], loading: false }) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'sermon-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/sermons/sermon-x/plan/manual', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en', i18n: { language: 'en' } }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn(), info: jest.fn(), dismiss: jest.fn() } }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => jest.requireActual('@test-utils/aiUsage').aiUsageStub() }));

// jsdom has neither of these; the saved words are matched to their moment by one (`planCellTimes.client.ts`).
beforeAll(() => {
  globalThis.TextEncoder = TextEncoder as typeof globalThis.TextEncoder;
  Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true,
    value: { digest: async (_name: string, bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest()).buffer } });
});

/** The plan on a laptop and the same plan on a phone, written in turn: the hand-made one, and the one beside the thoughts. */
const day = '2026-11-12T12:00:00.000Z', resource = { collection: 'sermons', id: 'sermon-x' };
const sermon = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', thoughts: [], planMode: 'manual',
  outline: { introduction: [{ id: 'p1', text: 'Opening point' }], main: [{ id: 'p2', text: 'Main point' }], conclusion: [] }, planText: { p1: 'First words', p2: 'Other words' } };
let stand: PageStand, Page: () => ReactNode;
afterEach(() => { watch.disconnect(); stand?.dispose(); });

const points = ['p1', 'p2'] as const;
type Cell = typeof points[number];
/** Every point has one Save, whatever it says it does. */
const card = (cell: Cell) => screen.getAllByRole('button', { name: /^plan\.(save|versions\.(save|keep))$/ })[points.indexOf(cell)].closest<HTMLElement>('.rounded-lg')!;
const button = (cell: Cell, name: string) => [...card(cell).querySelectorAll('button')].find(element => element.title.replace(/ \((⌘|Ctrl\+)S\)$/, '') === name);
const shown = (cell: Cell) => (card(cell).querySelector('.tiptap') ?? card(cell).querySelector('[data-testid=markdown], .plan-cell-reading'))!.textContent;
const stored = async (cell: Cell) => ((await stand.world.snapshot(resource)).value!.planText as Record<string, string>)[cell];
const history = () => JSON.stringify(stand.world.history(resource));
async function settle() { for (const ms of [0, 2000, 5000]) await stand.settle(ms); }
async function press(element: HTMLElement) { await act(async () => { fireEvent.click(element); }); await settle(); }

async function write(cell: Cell, text: string) {
  if (!card(cell).querySelector('.tiptap')) await press(button(cell, 'plan.editMode')!);
  const editor = mountedEditor(card(cell));
  act(() => { editor.view.dispatch(editor.state.tr.insertText(text, 1, editor.state.doc.content.size - 1)); });
  await settle();
}
const save = (cell: Cell) => press(button(cell, 'plan.save')!);
/** The phone types and saves the cell the way its own page does. */
async function phoneWrites(cell: Cell, text: string) {
  const { phone, laptop } = stand, editor = phone.editors.get('sermons/sermon-x') ?? await phone.open(resource);
  await phone.run(async () => {
    const { checkpoint } = editor.getState(), words = (checkpoint.draft!.planText as Record<string, string>)[cell];
    await editor.editPlanCell(planCellOpening(checkpoint, cell, words)!, text, undefined, undefined, phone.clock.capture('owner') ?? null);
    await editor.savePlanCells([cell]);
  });
  await stand.world.settle();
  if (laptop.online) await act(async () => { await laptop.refresh(resource); });
  await settle();
}
const comesBack = async () => { await act(async () => { await stand.laptop.goOnline(); await stand.laptop.refresh(resource); }); await settle(); };
const questionButtons = () => [...document.querySelectorAll('button')].map(element => element.textContent!)
  .filter(name => /^(dataSync\.(useLocalVersion|useStoredVersion|keepLocal|acceptRemote)|freshness\.conflict)/.test(name));
const seen = new Set<string>(), watch = new MutationObserver(() => { questionButtons().forEach(name => seen.add(name)); });
/** Everything that asked the person about the two texts, even for a moment: the buttons of a comparison, or a refused Save. */
const asked = () => [...seen, ...jest.mocked(toast.error).mock.calls.map(([message]) => message)];
const pause = () => stand.settle(65_000);

async function open(clocks = true, value: object = sermon) {
  jest.mocked(toast.error).mockClear();
  seen.clear();
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  stand = await startPageStand({ resource, value: value as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <TestProviders><Page /></TestProviders> });
  // The page stamps typing with the app's clock; on the stand that is the laptop's, set by its requests.
  jest.spyOn(actionClock, 'capture').mockImplementation(owner => clocks ? stand.laptop.clock.capture(owner) : undefined);
  await stand.settle(1000);
}
async function expectEnd(words: string, gaveWay: string) {
  expect({ asked: asked(), shown: shown('p1'), stored: await stored('p1'), phone: (stand.phone.shown(resource).draft!.planText as Record<string, string>).p1 })
    .toEqual({ asked: [], shown: words, stored: words, phone: words });
  expect(history()).toContain(gaveWay);
}

/** The page is closed and opened again, as after a reload of the tab. */
async function opensAgain() {
  stand.unmount();
  await stand.world.settle();
  await stand.laptop.reload();
  mockBrowser = { ...(mockBrowser as object), engine: stand.laptop.engine };
  await act(async () => {
    stand.laptop.run(() => render(<DataEngineProvider><TestProviders><Page /></TestProviders></DataEngineProvider>));
    await stand.world.settle();
  });
  await settle();
}
/** The page of the structure: its writer removes a point and brings it back. */
let structure: ReturnType<typeof useEngineStructureWriter>;
const StructurePage = () => {
  structure = useEngineStructureWriter(resource.id, 'owner');
  return null;
};
/** Another page of the same sermon in the same tab: what waits for the network goes on waiting. */
async function goesTo(page: () => ReactNode) {
  stand.unmount();
  cleanup();
  Page = page;
  await act(async () => {
    stand.laptop.run(() => render(<DataEngineProvider><TestProviders><Page /></TestProviders></DataEngineProvider>));
    await stand.world.settle();
  });
  await settle();
}
it.each([true, false])('one device: a point removed and brought back offline, then written on the hand-made plan, asks nothing (clock: %s)', async clock => {
  window.matchMedia = query => ({ matches: false, media: query, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn() }) as unknown as MediaQueryList;
  Page = () => <DataDocumentProvider resource={resource} options={{ readOnlyCopy: true }}><StructurePage /></DataDocumentProvider>;
  await open(clock, { ...sermon, planMode: 'ai' });
  stand.laptop.goOffline();
  const removed = captureOutlinePointRemoval(structure.document.data as unknown as Sermon, 'p1')!;
  await act(async () => { await structure.writer.changeOutlinePlan!(live => outlineWithoutPoint(live.outline, 'p1')); });
  await settle();
  await act(async () => { await structure.writer.restoreOutlinePoint!(removed); });
  await settle();
  await goesTo(PlanPage);
  await press(screen.getByRole('button', { name: 'plan.modeManual' }));
  await goesTo(ManualConspectusPage);
  await write('p1', 'Written after all that');
  await save('p1');
  await comesBack();
  expect({ asked: asked(), shown: shown('p1'), stored: await stored('p1'), other: await stored('p2'), mode: (await stand.world.snapshot(resource)).value!.planMode })
    .toEqual({ asked: [], shown: 'Written after all that', stored: 'Written after all that', other: 'Other words', mode: 'manual' });
});

describe.each<[string, () => ReactNode]>([['hand-made', ManualConspectusPage], ['beside the thoughts', PlanPage]])('the plan %s', (_name, page) => {
  beforeEach(() => {
    Page = page;
    window.matchMedia = query => ({ matches: false, media: query, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn() }) as unknown as MediaQueryList;
  });

  it('the laptop saved offline, and the phone wrote later: no window, the later words on both, the earlier ones in the history', async () => {
    await open();
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await save('p1');
    await pause();
    await phoneWrites('p1', 'Phone words');
    await comesBack();
    await expectEnd('Phone words', 'Laptop words');
  });

  it('the laptop typed offline without a Save, and the phone wrote later: nothing is asked before the server has answered that Save', async () => {
    await open();
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    await phoneWrites('p1', 'Phone words');
    await comesBack();
    expect({ asked: asked(), shown: shown('p1'), stored: await stored('p1') }).toEqual({ asked: [], shown: 'Laptop words', stored: 'Phone words' });
    await save('p1');
    await expectEnd('Phone words', 'Laptop words');
  });

  it.each(['saved offline', 'saved after coming back'])('the phone wrote earlier, and the laptop later, %s: no window, the words of the laptop on both', async when => {
    await open();
    stand.laptop.goOffline();
    await phoneWrites('p1', 'Phone words');
    await pause();
    await write('p1', 'Laptop words');
    if (when === 'saved offline') await save('p1');
    await comesBack();
    expect({ asked: asked(), shown: shown('p1') }).toEqual({ asked: [], shown: 'Laptop words' });
    if (when !== 'saved offline') await save('p1');
    await act(async () => { await stand.phone.refresh(resource); });
    await expectEnd('Laptop words', 'Phone words');
  });

  it('words typed on after the laptop came back are the latest, and the ones of the phone are in the history', async () => {
    await open();
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    await phoneWrites('p1', 'Phone words');
    await comesBack();
    await pause();
    await write('p1', 'Laptop words, typed on');
    await save('p1');
    await act(async () => { await stand.phone.refresh(resource); });
    await expectEnd('Laptop words, typed on', 'Phone words');
  });

  it('a Save of another point, while a point waits unsaved, asks nothing about it', async () => {
    await open();
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await write('p2', 'Saved beside it');
    await save('p2');
    await pause();
    await phoneWrites('p1', 'Phone words');
    await comesBack();
    expect({ asked: asked(), shown: shown('p1'), other: await stored('p2') }).toEqual({ asked: [], shown: 'Laptop words', other: 'Saved beside it' });
    await save('p1');
    await expectEnd('Phone words', 'Laptop words');
  });

  it.each(['keeps the own words', 'takes the saved ones'])('the server does not know the order: it is asked once, with the words that stand against each other, and the person %s', async choice => {
    await open();
    jest.spyOn(stand.phone.clock, 'capture').mockReturnValue(undefined);
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    await phoneWrites('p1', 'Phone words');
    await comesBack();
    expect(asked()).toEqual([]);
    await save('p1');
    expect(screen.getAllByLabelText(/^dataSync\.your(Field)?Version$/).map(element => element.textContent)).toEqual(['Laptop words']);
    expect(screen.getAllByLabelText(/^dataSync\.stored(Field)?Version$/).map(element => element.textContent)).toEqual(['Phone words']);
    const mine = choice === 'keeps the own words';
    await press(screen.getByRole('button', { name: mine ? 'dataSync.useLocalVersion' : 'dataSync.useStoredVersion' }));
    const confirm = screen.queryByRole('button', { name: /confirm$/ });
    if (confirm) await press(confirm);
    await act(async () => { await stand.phone.refresh(resource); });
    expect({ questions: questionButtons(), shown: shown('p1'), stored: await stored('p1') }).toEqual({ questions: [], shown: mine ? 'Laptop words' : 'Phone words', stored: mine ? 'Laptop words' : 'Phone words' });
  });

  it('without a clock on the laptop the page compares the two texts at once, as before', async () => {
    await open(false);
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    await phoneWrites('p1', 'Phone words');
    await comesBack();
    expect(questionButtons()).toEqual(['dataSync.useLocalVersion', 'dataSync.useStoredVersion']);
  });

  it.each([true, false])('words left unsaved wait in their own point when the page is opened again, and one press writes them (clock: %s)', async clock => {
    await open(clock);
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    await phoneWrites('p1', 'Phone words');
    stand.laptop.online = true;
    await opensAgain();
    expect(asked()).toEqual([]);
    expect(await stored('p1')).toBe('Phone words');
    if (clock) {
      // The phone wrote later: its words stand in the plan, the earlier ones are the version before them.
      expect(shown('p1')).toBe('Phone words');
      expect(screen.queryByText('plan.versions.unknown')).toBeNull();
      await press(screen.getByRole('button', { name: 'plan.versions.earlier' }));
      await press(screen.getByRole('button', { name: /plan\.versions\.difference/ }));
    } else expect(screen.getByText('plan.versions.unknown')).toBeInTheDocument();
    // Without a clock nobody knows which is the later one: the two stand one under the other, and he is asked.
    const lines = (tag: string) => Array.from(document.querySelectorAll(tag), row => row.textContent);
    expect([lines('del'), lines('ins')]).toEqual([['−Phone words'], ['+Laptop words']]);
    await press(screen.getByRole('button', { name: 'plan.versions.save' }));
    await act(async () => { await stand.phone.refresh(resource); });
    // He saw both and chose: an ordinary edit over the words he saw, with nothing left to ask on either device.
    expect({ asked: asked(), shown: shown('p1'), stored: await stored('p1'), phone: (stand.phone.shown(resource).draft!.planText as Record<string, string>).p1 })
      .toEqual({ asked: [], shown: 'Laptop words', stored: 'Laptop words', phone: 'Laptop words' });
    expect(screen.queryByRole('group', { name: 'plan.versions.label' })).toBeNull();
  });

  it('the Save of a version saves the words typed beside it under the moment they were typed: later ones of the phone win', async () => {
    const [intro] = sermon.outline.introduction;
    await open(true, { ...sermon, outline: { ...sermon.outline, introduction: [{ ...intro, subPoints: [{ id: 's1', text: 'Step', position: 1 }] }] },
      planText: { ...sermon.planText, s1: 'First step' } });
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    stand.laptop.online = true;
    await opensAgain();
    stand.laptop.goOffline();
    if (screen.queryByRole('button', { name: 'plan.versions.save' })) await press(screen.getByRole('button', { name: 'plan.versions.earlier' }));
    const pencils = [...card('p1').querySelectorAll('button')].filter(element => element.title === 'plan.editMode');
    await press(pencils[1]);
    const editor = mountedEditor(card('p1'));
    act(() => { editor.view.dispatch(editor.state.tr.insertText('Laptop step', 1, editor.state.doc.content.size - 1)); });
    await settle();
    await pause();
    const { phone } = stand, away = phone.editors.get('sermons/sermon-x') ?? await phone.open(resource);
    await phone.run(async () => {
      await away.editPlanCell(planCellOpening(away.getState().checkpoint, 's1', 'First step')!, 'Phone step', undefined, undefined, phone.clock.capture('owner') ?? null);
      await away.savePlanCells(['s1']);
    });
    await stand.world.settle();
    await pause();
    // The version of the point says nothing about the step: both are on the screen, and one Save sends both.
    if (!screen.queryByRole('button', { name: 'plan.versions.save' })) await press(screen.getAllByRole('button', { name: /^plan\.versions\.(earlier|later)$/ }).find(element => !element.hasAttribute('disabled'))!);
    expect(card('p1')).toHaveTextContent('Laptop step');
    await press(screen.getByRole('button', { name: 'plan.versions.save' }));
    await comesBack();
    const plan = (await stand.world.snapshot(resource)).value!.planText;
    expect({ asked: asked(), plan }).toEqual({ asked: [], plan: expect.objectContaining({ p1: 'Laptop words', s1: 'Phone step' }) });
    expect(history()).toContain('Laptop step');
  });

  it('the pencil on words left on this device lays them unsaved: the text of the plan stays a turn away, and may be kept', async () => {
    await open();
    stand.laptop.goOffline();
    await write('p1', 'Laptop words');
    await pause();
    stand.laptop.online = true;
    await opensAgain();
    const turner = () => screen.queryByRole('group', { name: 'plan.versions.label' });
    if (!turner()) throw new Error('The words left on this device are no version of their point');
    if (!screen.queryByRole('button', { name: 'plan.versions.save' })) await press(screen.getByRole('button', { name: 'plan.versions.later' }));
    if (document.querySelector('del')) await press(screen.getByRole('button', { name: /plan\.versions\.difference/ }));
    await press(button('p1', 'plan.editMode')!);
    expect(shown('p1')).toBe('Laptop words');
    // The document of the engine holds the laid words already; the saved ones are what the server has.
    await press(screen.getByRole('button', { name: 'plan.versions.earlier' }));
    expect(shown('p1')).toBe('First words');
    await press(screen.getByRole('button', { name: 'plan.versions.keep' }));
    const discard = screen.queryByRole('button', { name: 'plan.versions.discard.confirm' });
    if (discard) await press(discard);
    expect({ asked: asked(), shown: shown('p1'), stored: await stored('p1'), left: turner() })
      .toEqual({ asked: [], shown: 'First words', stored: 'First words', left: null });
    await opensAgain();
    expect({ shown: shown('p1'), left: turner() }).toEqual({ shown: 'First words', left: null });
  });
});
