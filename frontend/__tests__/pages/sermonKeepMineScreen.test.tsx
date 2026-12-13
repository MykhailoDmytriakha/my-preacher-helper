import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import SermonDetailPage from '@/(pages)/(private)/sermons/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TestProviders } from '@test-utils/test-providers';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'sermon-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/sermons/sermon-x', useSearchParams: () => ({ get: () => null }) }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@components/AudioRecorder', () => ({ AudioRecorder: () => null }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));

jest.mock('@tiptap/react', () => {
  const actual = jest.requireActual<typeof import('@tiptap/react')>('@tiptap/react');
  return { ...actual, useEditor: (...args: Parameters<typeof actual.useEditor>) => {
    const editor = actual.useEditor(...args);
    if (editor) mockEditors.add(editor);
    return editor;
  } };
});
const mockEditors = new Set<import('@tiptap/core').Editor>();

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'sermons', id: 'sermon-x' };
const lists = { introduction: ['card', 'other'], main: [], conclusion: [], ambiguous: [] };
const sermon = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
  thoughts: ['card', 'other'].map(id => ({ id, text: 'Opening', tags: [], date: day })) };

/**
 * «Keep my changes» on the real sermon page. The title and a thought's window are manual forms: typing is held on the
 * device and the Save button writes it, so «A, a pause, B» is two Saves.
 */
type FieldName = 'title' | 'thought';
interface Field { name: FieldName; opening: string; save(words: string): Promise<void>; shown(): string; stored(): Promise<string>; stamp?: { field: 'thought-text'; rowId: string }; write(value: any, words: string): any }
let stand: PageStand;
afterEach(() => { mockEditors.clear(); stand?.dispose(); });
const settle = (ms = 0) => stand.settle(ms);
async function saveTitle(words: string) {
  fireEvent.click(screen.getAllByTitle('common.edit')[0]);
  await settle();
  act(() => { fireEvent.change(screen.getByLabelText('common.editTitleInput'), { target: { value: words } }); });
  await settle(100);
  await act(async () => { fireEvent.click(screen.getByTitle('common.save')); });
  await settle(1600);
}
const modalEditor = () => [...mockEditors].reverse().find(editor => !editor.isDestroyed && document.querySelector('[role=dialog]')?.contains(editor.view.dom))!;
async function openThought() {
  fireEvent.click(screen.getAllByLabelText('thought.optionsMenuLabel')[0]);
  await settle();
  fireEvent.click(screen.getAllByText('common.edit').find(element => element.closest('[role=menu]') || element.tagName === 'BUTTON')!);
  await settle(300);
  expect(document.querySelector('[role=dialog]')).toBeTruthy();
}
const typeInThought = (words: string) => { const editor = modalEditor(); act(() => { editor.view.dispatch(editor.state.tr.insertText(words, 1, editor.state.doc.content.size - 1)); }); };
async function saveThought(words: string) {
  await openThought();
  typeInThought(words);
  await settle(100);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'buttons.save' })); });
  await settle(1600);
}
const fields: Record<FieldName, Field> = {
  title: { name: 'title', opening: 'Opening', save: saveTitle, shown: () => screen.getByRole('heading', { level: 1 }).textContent!.trim(),
    stored: async () => String((await stand.world.snapshot(resource)).value!.title), write: (value, words) => ({ ...value, title: words }) },
  thought: { name: 'thought', opening: 'Opening', save: saveThought, stamp: { field: 'thought-text', rowId: 'card' },
    shown: () => document.body.textContent!.includes('Words') ? 'unused' : 'unused', stored: async () => String(((await stand.world.snapshot(resource)).value!.thoughts as any[]).find(thought => thought.id === 'card').text),
    write: (value, words) => ({ ...value, thoughts: value.thoughts.map((thought: any) => thought.id === 'card' ? { ...thought, text: words } : thought) }) },
};
/** The comparison labels its sides «your/stored version», or «your/stored field version» when it names the field. */
const side = (kind: 'your' | 'stored') => screen.queryAllByLabelText(new RegExp(`^dataSync\\.${kind}(Field)?Version$`)).map(element => element.textContent);
const questions = () => ({ mine: side('your'), saved: side('stored') });
/** A question is on the screen: the words comparison, or only the two buttons. */
const asked = () => screen.queryAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ }).length > 0;
async function finish() { for (const ms of [0, 1600, 2000, 5000]) await settle(ms); }
async function answer(choice: 'keep' | 'take', beforeConfirm?: () => Promise<void>) {
  const name = choice === 'keep' ? /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ : /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/;
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
  const confirm = screen.queryByRole('button', { name: /^(common\.discardText|dataSync\.confirmStoredField|dataSync\.confirmStoredFields)\.confirm$/ });
  if (confirm) {
    await beforeConfirm?.();
    await act(async () => { fireEvent.click(confirm); });
  } else if (beforeConfirm) throw new Error('No confirmation was asked before the saved version replaced the field');
  await finish();
}
async function open() {
  stand = await startPageStand({ resource, value: sermon as never, setBrowser: b => { mockBrowser = b; }, page: () => <TestProviders><SermonDetailPage /></TestProviders> });
  await settle(1000);
  stand.laptop.goOffline();
}
const phoneSaves = (field: Field, words: string) => stand.phoneSaves(value => field.write(value, words), field.stamp);

const keepButton = /^(dataSync\.keepLocal|dataSync\.useLocalVersion|freshness\.conflictKeepMine)$/;

describe('sermon thought window: the comparison inside the window', () => {
  const field = fields.thought;
  async function reachWindow() {
    await open();
    await field.save('Words A');
    await field.save('Words B');
    await phoneSaves(field, 'Words P');
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
    await openThought();
    await finish();
    const dialog = document.querySelector('[role=dialog]') as HTMLElement;
    return {
      labelled: (label: string) => screen.getAllByLabelText(new RegExp(`^${label.replace('Version', '(Field)?Version')}$`)).filter(element => dialog.contains(element)).map(element => element.textContent),
      keep: () => screen.getAllByRole('button', { name: keepButton }).filter(element => dialog.contains(element))[0],
    };
  }
  it('shows B and P (the latest own words)', async () => {
    const inWindow = await reachWindow();
    expect(inWindow.labelled('dataSync.yourVersion')).toEqual(['Words B']);
    expect(inWindow.labelled('dataSync.storedVersion')).toEqual(['Words P']);
  });
  it('its button keeps B, whatever the comparison shows', async () => {
    const inWindow = await reachWindow();
    await act(async () => { fireEvent.click(inWindow.keep()); });
    await finish();
    expect(await field.stored()).toBe('Words B');
  });
  it('its button keeps exactly the words the comparison shows', async () => {
    const inWindow = await reachWindow();
    const [shownAsMine] = inWindow.labelled('dataSync.yourVersion');
    await act(async () => { fireEvent.click(inWindow.keep()); });
    await finish();
    expect(await field.stored()).toBe(shownAsMine);
  });
});

describe('sermon title: the comparison while its editor is open', () => {
  const field = fields.title;
  async function reachOpenEditor() {
    await open();
    await field.save('Words A');
    await field.save('Words B');
    await phoneSaves(field, 'Words P');
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
    fireEvent.click(screen.getAllByTitle('common.edit')[0]);
    await finish();
  }
  it('shows B and P (the latest own words) when the person opens the title again', async () => {
    await reachOpenEditor();
    expect(questions()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
  });
  it('its button keeps exactly the words the comparison shows, and they are B', async () => {
    await reachOpenEditor();
    const shownAsMine = screen.queryAllByLabelText('dataSync.yourVersion')[0]?.textContent;
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: keepButton })[0]); });
    await finish();
    if (shownAsMine !== undefined) expect(await field.stored()).toBe(shownAsMine);
    expect(await field.stored()).toBe('Words B');
  });
});

describe.each(['title', 'thought'] as const)('sermon %s: «Keep my changes» on the page', name => {
  const field = fields[name];
  async function reachComparison() {
    await open();
    await field.save('Words A');
    await field.save('Words B');
    await phoneSaves(field, 'Words P');
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
  }
  it('shows the words of the single Save it compares (control: one own Save)', async () => {
    await open();
    await field.save('Words B');
    await phoneSaves(field, 'Words P');
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
    expect(questions()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
    await answer('keep');
    expect(await field.stored()).toBe('Words B');
    expect(asked()).toBe(false);
    expect(await stand.world.questions()).toEqual([]);
  });
  it('shows B and P on the screen after two own Saves', async () => {
    await reachComparison();
    expect(questions()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
  });
  it('keeps B after two own Saves and asks nothing more', async () => {
    await reachComparison();
    expect(screen.queryAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine)$/ })).toHaveLength(1);
    await answer('keep');
    expect(await field.stored()).toBe('Words B');
    expect(screen.queryAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine)$/ })).toHaveLength(0);
    expect(await stand.world.questions()).toEqual([]);
  });
  it('takes the saved words only after a confirmation, and asks nothing more', async () => {
    await reachComparison();
    await answer('take', async () => {
      // Nothing is replaced before the person confirms.
      expect(asked()).toBe(true);
    });
    expect(await field.stored()).toBe('Words P');
    expect(asked()).toBe(false);
    expect(await stand.world.questions()).toEqual([]);
  });
  it('never replaces them with words nobody saw: the other device saves again between «Take saved» and its confirmation', async () => {
    await reachComparison();
    await answer('take', async () => { await phoneSaves(field, 'Words Q'); });
    expect(await field.stored()).toBe('Words Q');
    if (asked()) expect(questions()).toEqual({ mine: ['Words B'], saved: ['Words Q'] });
  });
  it('lets a later save of the phone stand over words typed and then typed back (Opening, A, Opening)', async () => {
    await open();
    await field.save('Words A');
    await field.save(field.opening);
    await phoneSaves(field, 'Words P');
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
    // The phone saved last, and here nothing of the person's own is left to set against it.
    if (asked()) expect(questions()).toEqual({ mine: [field.opening], saved: ['Words P'] });
    else expect(await stand.world.questions()).toEqual([]);
    expect(await field.stored()).toBe('Words P');
  });
  it('asks when the original words were saved again after the phone, and shows them as mine', async () => {
    await open();
    await field.save('Words A');
    await phoneSaves(field, 'Words P');
    await settle(3000);
    await field.save(field.opening);
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
    expect(questions()).toEqual({ mine: [field.opening], saved: ['Words P'] });
    expect(await field.stored()).toBe('Words P');
    await answer('keep');
    expect(await field.stored()).toBe(field.opening);
    expect(asked()).toBe(false);
  });
  it('keeps B saved while the comparison is already on the screen', async () => {
    await reachComparison();
    await field.save('Words C').catch(() => undefined);
    await finish();
    if (asked()) await answer('keep');
    // Words typed in a window that is still open are not lost: they are on the server, or still in the open window, ready to Save.
    if (await field.stored() !== 'Words C') {
      expect([...mockEditors].filter(editor => !editor.isDestroyed).map(editor => editor.getText())).toContain('Words C');
      expect(screen.getByRole('button', { name: 'buttons.save' })).toBeEnabled();
    }
    expect(asked()).toBe(false);
    expect(await stand.world.questions()).toEqual([]);
  });
  it('never erases words another device saved after the comparison appeared', async () => {
    await reachComparison();
    await phoneSaves(field, 'Words Q');
    await settle(100);
    const atClick = questions();
    if (asked()) await answer('keep');
    await finish();
    // The button may keep B over Q only when Q was on the screen when it was pressed.
    if (!atClick.saved.includes('Words Q')) expect(await field.stored()).toBe('Words Q');
  });
});
