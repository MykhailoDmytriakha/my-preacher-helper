import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import GroupDetailPage from '@/(pages)/(private)/groups/[id]/page';
import { act } from '@testing-library/react';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'group-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'group-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/groups/group-x', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useSeries', () => ({ useSeries: () => ({ series: [] }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'sunday' } }) }));
jest.mock('react-day-picker/dist/style.css', () => ({}));
jest.mock('@/hooks/useStickyOffsets', () => ({ ...jest.requireActual('@/hooks/useStickyOffsets'),
  useStickyOffsets: () => ({ setHeaderRef: jest.fn(), navHeight: 65, belowHeader: 65 }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, ownedBy, editable = true }: any) =>
    <textarea aria-label="editor" value={ownedBy?.live() ?? value} readOnly={!editable} onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />,
}));

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'groups', id: 'group-x' };
const group = { userId: 'owner', title: 'Group', status: 'draft', createdAt: day, updatedAt: day, meetingDates: [],
  templates: [{ id: 'block', type: 'topic', title: 'Opening', status: 'draft', content: 'Opening', scriptureRefs: [], questions: [], createdAt: day, updatedAt: day }],
  flow: [{ id: 'step', templateId: 'block', order: 1, durationMin: 10 }] };

/**
 * «Keep my changes» on the real group page, field by field: the comparison on the screen shows exactly the words each button
 * saves, and the button keeps the LATEST words typed. The page, the engine and the server are real; the phone is a second device.
 */
interface Field { name: string; leaf: string; root: 'templates' | 'flow'; rowId: string; stamp: 'group-block-title' | 'group-block-content' | 'group-step-duration'; opening: string; words: (kind: string) => string }
const fields: Field[] = [
  { name: 'block title', leaf: 'title', root: 'templates', rowId: 'block', stamp: 'group-block-title', opening: 'Opening', words: kind => `Title ${kind}` },
  { name: 'block content', leaf: 'content', root: 'templates', rowId: 'block', stamp: 'group-block-content', opening: 'Opening', words: kind => `Content ${kind}` },
  { name: 'step duration', leaf: 'durationMin', root: 'flow', rowId: 'step', stamp: 'group-step-duration', opening: '10', words: kind => String({ A: 21, B: 22, P: 23, Q: 24, C: 25, N: 31 }[kind as 'A']) },
];
/** How the comparison writes words of a field (a duration carries its unit). */
const said = (field: Field, words: string) => field.leaf === 'durationMin' ? `${words} groupFlow.minutesShort` : words;
const typed = (field: Field, kind: string) => (field.leaf === 'durationMin' ? Number(field.words(kind)) : field.words(kind));
const control = (field: Field) => field.leaf === 'title' ? document.getElementById('block-title')! : field.leaf === 'durationMin'
  ? document.getElementById('step-duration')! : screen.getByLabelText('editor');
const type = (field: Field, words: string) => act(() => { fireEvent.change(control(field), { target: { value: words } }); });
const shown = (field: Field) => (control(field) as HTMLInputElement).value;
const rowOf = (field: Field, value: Record<string, any>) => value[field.root].find((row: any) => row.id === field.rowId);
const stored = async (stand: PageStand, field: Field) => String(rowOf(field, (await stand.world.snapshot(resource)).value as any)[field.leaf]);
const withWords = (field: Field, words: string | number) => (value: any) => ({ ...value,
  [field.root]: value[field.root].map((row: any) => row.id === field.rowId ? { ...row, [field.leaf]: words } : row) });
const questions = () => ({
  titles: screen.queryAllByRole('region', { name: 'dataSync.versionComparison' }).length,
  mine: screen.queryAllByLabelText('dataSync.yourVersion').map(element => element.textContent),
  saved: screen.queryAllByLabelText('dataSync.storedVersion').map(element => element.textContent),
});
const asked = () => screen.queryAllByLabelText('dataSync.yourVersion').length > 0;
async function answer(stand: PageStand, choice: 'keep' | 'take', beforeConfirm?: () => Promise<void>) {
  const name = choice === 'keep' ? /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ : /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/;
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
  const confirm = screen.queryByRole('button', { name: /^(common\.discardText|dataSync\.confirmStoredField|dataSync\.confirmStoredFields)\.confirm$/ });
  if (confirm) {
    await beforeConfirm?.();
    await act(async () => { fireEvent.click(confirm); });
  } else if (beforeConfirm) throw new Error('No confirmation was asked before the saved version replaced the field');
  await finish(stand);
}
async function finish(stand: PageStand) { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); }
async function unsent(stand: PageStand) {
  const recoverable = await stand.laptop.run(() => stand.laptop.engine.listRecoverable());
  return { questions: await stand.world.questions(), recoverable: recoverable.length, panel: screen.queryAllByRole('combobox', { name: 'dataSync.recoveryLabel' }).length };
}
let stand: PageStand;
afterEach(() => { stand?.dispose(); });
async function open(field: Field) {
  stand = await startPageStand({ resource, value: group as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <GroupDetailPage /> });
  fireEvent.click(screen.getAllByRole('button').find(button => button.textContent?.includes('Opening'))!);
  await stand.settle();
  expect(control(field)).toBeTruthy();
  stand.laptop.goOffline();
}
async function phoneSaves(field: Field, words: string | number) {
  await stand.phoneSaves(withWords(field, words), field.leaf === 'durationMin' ? { field: field.stamp, rowId: field.rowId } : { field: field.stamp, rowId: field.rowId });
}
/** Offline: A, a pause (autosave), B. Another device saves P. The connection returns and the comparison appears. */
async function reachComparison(field: Field, pauseAfterB = true) {
  await open(field);
  type(field, field.words('A'));
  await stand.settle(1600);
  type(field, field.words('B'));
  if (pauseAfterB) await stand.settle(1600);
  await phoneSaves(field, typed(field, 'P'));
  await act(async () => { await stand.laptop.goOnline(); });
  await finish(stand);
}

describe.each(fields)('group $name: «Keep my changes» on the page', field => {
  it.each([true, false])('shows B and P, keeps B, asks nothing more (B saved before the connection returned: %s)', async pause => {
    await reachComparison(field, pause);
    expect(asked()).toBe(true);
    expect(questions()).toMatchObject({ titles: 1, mine: [said(field, field.words('B'))], saved: [said(field, field.words('P'))] });
    await answer(stand, 'keep');
    expect(shown(field)).toBe(field.words('B'));
    expect(await stored(stand, field)).toBe(field.words('B'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('takes the saved words only after a confirmation, and asks nothing more', async () => {
    await reachComparison(field);
    expect(questions()).toMatchObject({ mine: [said(field, field.words('B'))], saved: [said(field, field.words('P'))] });
    await answer(stand, 'take', async () => {
      // Nothing is replaced before the person confirms.
      expect(shown(field)).toBe(field.words('B'));
      expect(asked()).toBe(true);
    });
    expect(shown(field)).toBe(field.words('P'));
    expect(await stored(stand, field)).toBe(field.words('P'));
    expect(asked()).toBe(false);
    expect(await stand.world.questions()).toEqual([]);
  });

  it('never replaces them with words nobody saw: the other device saves again between «Take saved» and its confirmation', async () => {
    await reachComparison(field);
    await answer(stand, 'take', async () => { await phoneSaves(field, typed(field, 'Q')); });
    expect(await stored(stand, field)).toBe(field.words('Q'));
    if (asked()) expect(questions()).toMatchObject({ mine: [said(field, field.words('B'))], saved: [said(field, field.words('Q'))] });
    else expect(shown(field)).toBe(field.words('Q'));
  });

  it('takes the saved words without losing a later own edit of a field that was not compared', async () => {
    const neighbour = fields.find(other => other !== field && other.leaf !== 'content')!;
    await reachComparison(field);
    type(neighbour, neighbour.words('N'));
    await stand.settle(100);
    await answer(stand, 'take');
    expect(shown(field)).toBe(field.words('P'));
    expect(await stored(stand, field)).toBe(field.words('P'));
    expect(await stored(stand, neighbour)).toBe(neighbour.words('N'));
    expect(shown(neighbour)).toBe(neighbour.words('N'));
    expect(asked()).toBe(false);
  });

  it('lets a later save of the phone stand over words typed and then typed back (Opening, A, Opening)', async () => {
    await open(field);
    type(field, field.words('A'));
    await stand.settle(1600);
    type(field, field.opening);
    await stand.settle(1600);
    await phoneSaves(field, typed(field, 'P'));
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
    // The phone saved last, and here nothing of the person's own is left to set against it.
    if (asked()) expect(questions()).toMatchObject({ mine: [said(field, field.opening)], saved: [said(field, field.words('P'))] });
    else {
      expect(shown(field)).toBe(field.words('P'));
      expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
    }
    expect(await stored(stand, field)).toBe(field.words('P'));
  });

  it.each([false, true])('takes exactly the saved field after typing again and keeps a neighbouring edit if present (%s)', async withNeighbour => {
    const neighbour = fields.find(other => other !== field && other.leaf !== 'content')!;
    await open(field);
    type(field, field.words('A'));
    await stand.settle(1600);
    await phoneSaves(field, typed(field, 'P'));
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
    type(field, field.words('C'));
    if (withNeighbour) type(neighbour, neighbour.words('N'));
    await stand.settle(180);
    expect(questions()).toMatchObject({ mine: [said(field, field.words('C'))], saved: [said(field, field.words('P'))] });
    await answer(stand, 'take');
    expect(await stored(stand, field)).toBe(field.words('P'));
    expect(shown(field)).toBe(field.words('P'));
    if (withNeighbour) expect(await stored(stand, neighbour)).toBe(neighbour.words('N'));
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('keeps B typed while the comparison is already on the screen', async () => {
    await reachComparison(field);
    expect(questions()).toMatchObject({ mine: [said(field, field.words('B'))], saved: [said(field, field.words('P'))] });
    type(field, field.words('C'));
    await stand.settle(100);
    const compared = questions();
    await answer(stand, 'keep');
    expect(compared.mine).toEqual([said(field, field.words('C'))]);
    expect(shown(field)).toBe(field.words('C'));
    expect(await stored(stand, field)).toBe(field.words('C'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('keeps the neighbouring field the person changed while the comparison was on the screen', async () => {
    const neighbour = fields.find(other => other !== field && other.leaf !== 'content')!;
    await reachComparison(field);
    type(neighbour, neighbour.words('N'));
    await stand.settle(100);
    await answer(stand, 'keep');
    expect(shown(field)).toBe(field.words('B'));
    expect(shown(neighbour)).toBe(neighbour.words('N'));
    expect(await stored(stand, field)).toBe(field.words('B'));
    expect(await stored(stand, neighbour)).toBe(neighbour.words('N'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('never erases words another device saved after the comparison appeared', async () => {
    await reachComparison(field);
    expect(questions()).toMatchObject({ mine: [said(field, field.words('B'))], saved: [said(field, field.words('P'))] });
    await phoneSaves(field, typed(field, 'Q'));
    await stand.settle(100);
    const atClick = questions();
    if (asked() || screen.queryAllByRole('button', { name: /freshness\.conflictKeepMine|dataSync\.useLocalVersion/ }).length) await answer(stand, 'keep');
    await finish(stand);
    // The button may keep B over Q only when Q was on the screen when it was pressed.
    if (!atClick.saved.includes(said(field, field.words('Q')))) expect(await stored(stand, field)).toBe(field.words('Q'));
  });
});

describe('group page: several fields wait for a decision, each is compared on its own', () => {
  async function reachSeveral() {
    await open(fields[0]);
    for (const field of fields) { type(field, field.words('A')); await stand.settle(1600); type(field, field.words('B')); await stand.settle(1600); }
    for (const field of fields) await phoneSaves(field, typed(field, 'P'));
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
  }
  /** Answers every question the screen asks, one after another, and returns what each one showed. */
  async function walk(choose: (step: number) => 'keep' | 'take') {
    const steps: { mine: (string | null)[]; saved: (string | null)[] }[] = [];
    let restored = 0;
    for (let step = 0; step < 6; step += 1) {
      // The fields saved after the compared one wait together as unsent words. Restored, they are compared with the saved ones.
      const copies = screen.queryByRole('combobox', { name: 'dataSync.recoveryLabel' }) as HTMLSelectElement | null;
      if (!asked() && copies) {
        await act(async () => { fireEvent.change(copies, { target: { value: copies.options[copies.options.length - 1].value } }); });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' })); });
        await finish(stand);
        restored += 1;
      }
      if (!asked()) break;
      const { mine, saved } = questions();
      steps.push({ mine, saved });
      await answer(stand, choose(step));
    }
    return { steps, restored };
  }
  const bWords = fields.map(field => said(field, field.words('B'))), pWords = fields.map(field => said(field, field.words('P')));

  it('compares the field of the first Save, and keeps B in every field', async () => {
    await reachSeveral();
    const { steps, restored } = await walk(() => 'keep');
    expect(restored).toBe(1);
    expect(steps).toEqual([0, 2, 1].map(index => ({ mine: [bWords[index]], saved: [pWords[index]] })));
    for (const field of fields) expect(await stored(stand, field)).toBe(field.words('B'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('takes the saved words in the first step and keeps B in the others', async () => {
    await reachSeveral();
    const { steps } = await walk(step => step === 0 ? 'take' : 'keep');
    expect(steps.map(step => step.saved)).toEqual([0, 2, 1].map(index => [pWords[index]]));
    const taken = fields.filter(field => steps[0].saved.includes(said(field, field.words('P'))));
    expect(taken).toHaveLength(1);
    for (const field of fields) expect(await stored(stand, field)).toBe(field === taken[0] ? field.words('P') : field.words('B'));
    expect(asked()).toBe(false);
  });
});
