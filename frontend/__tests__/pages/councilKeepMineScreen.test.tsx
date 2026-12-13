import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import CouncilDetailPage from '@/(pages)/(private)/care/council/[id]/page';
import { councilTopicTextId } from '@/data-engine/councilTopicTextAction';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'council-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'council-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/care/council/council-x', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('@/hooks/useCouncilsRead', () => ({ useCouncilsRead: () => ({ councils: [], loading: false, error: null, refresh: jest.fn() }) }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, ownedBy }: any) => <textarea aria-label="editor" value={ownedBy?.live() ?? value} onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />,
}));

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'councils', id: 'council-x' };
const council = { userId: 'owner', title: 'Council', status: 'preparing', date: day, createdAt: day, updatedAt: day,
  topics: [{ id: 'topic', title: 'Opening', kind: 'decision', summary: '', questions: [{ id: 'question', question: 'Opening' }], options: [] }] };

/**
 * «Keep my changes» on the real council page, field by field: the comparison on the screen shows exactly the words each button
 * saves, and the button keeps the LATEST words typed. The page, the engine and the server are real; the phone is a second device.
 */
interface Field { name: string; place: string; stamp: { field: 'council-topic-title' | 'council-topic-text'; rowId: string }; opening: string; words: (kind: string) => string;
  read: (value: any) => string; write: (value: any, words: string) => any }
const fields: Field[] = [
  { name: 'section title', place: 'council.detail.newTopicPlaceholder', stamp: { field: 'council-topic-title', rowId: 'topic' }, opening: 'Opening',
    words: kind => `Title ${kind}`, read: value => value.topics[0].title,
    write: (value, words) => ({ ...value, topics: value.topics.map((topic: any) => ({ ...topic, title: words })) }) },
  { name: 'section question', place: 'council.topic.questionPlaceholder', stamp: { field: 'council-topic-text', rowId: councilTopicTextId('topic', 'question', 'question') }, opening: 'Opening',
    words: kind => `Question ${kind}`, read: value => value.topics[0].questions[0].question,
    write: (value, words) => ({ ...value, topics: value.topics.map((topic: any) => ({ ...topic, questions: topic.questions.map((question: any) => ({ ...question, question: words })) })) }) },
];
const control = (field: Field) => screen.getByPlaceholderText(field.place) as HTMLInputElement;
const type = (field: Field, words: string) => act(() => { fireEvent.change(control(field), { target: { value: words } }); });
const shown = (field: Field) => control(field).value;
const stored = async (stand: PageStand, field: Field) => field.read((await stand.world.snapshot(resource)).value);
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
async function open() {
  stand = await startPageStand({ resource, value: council as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <CouncilDetailPage /> });
  fireEvent.click(screen.getByRole('button', { name: 'council.topic.edit' }));
  await stand.settle();
  stand.laptop.goOffline();
}
const phoneSaves = (field: Field, words: string) => stand.phoneSaves(value => field.write(value, words), field.stamp);
/** Offline: A, a pause (autosave), B. Another device saves P. The connection returns and the comparison appears. */
async function reachComparison(field: Field, pauseAfterB = true) {
  await open();
  type(field, field.words('A'));
  await stand.settle(1600);
  type(field, field.words('B'));
  if (pauseAfterB) await stand.settle(1600);
  await phoneSaves(field, field.words('P'));
  await act(async () => { await stand.laptop.goOnline(); });
  await finish(stand);
}

describe.each(fields)('council $name: «Keep my changes» on the page', field => {
  it.each([true, false])('shows B and P, keeps B, asks nothing more (B saved before the connection returned: %s)', async pause => {
    await reachComparison(field, pause);
    expect(asked()).toBe(true);
    expect(questions()).toMatchObject({ titles: 1, mine: [field.words('B')], saved: [field.words('P')] });
    await answer(stand, 'keep');
    expect(shown(field)).toBe(field.words('B'));
    expect(await stored(stand, field)).toBe(field.words('B'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('takes the saved words only after a confirmation, and asks nothing more', async () => {
    await reachComparison(field);
    expect(questions()).toMatchObject({ mine: [field.words('B')], saved: [field.words('P')] });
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
    await answer(stand, 'take', async () => { await phoneSaves(field, field.words('Q')); });
    expect(await stored(stand, field)).toBe(field.words('Q'));
    if (asked()) expect(questions()).toMatchObject({ mine: [field.words('B')], saved: [field.words('Q')] });
    else expect(shown(field)).toBe(field.words('Q'));
  });

  it('takes the saved words without losing a later own edit of a field that was not compared', async () => {
    const neighbour = fields.find(other => other !== field)!;
    await reachComparison(field);
    type(neighbour, neighbour.words('N'));
    await stand.settle(100);
    await answer(stand, 'take');
    expect(shown(field)).toBe(field.words('P'));
    expect(await stored(stand, field)).toBe(field.words('P'));
    expect(shown(neighbour)).toBe(neighbour.words('N'));
    expect(await stored(stand, neighbour)).toBe(neighbour.words('N'));
    expect(asked()).toBe(false);
  });

  it('lets a later save of the phone stand over words typed and then typed back (Opening, A, Opening)', async () => {
    await open();
    type(field, field.words('A'));
    await stand.settle(1600);
    type(field, field.opening);
    await stand.settle(1600);
    await phoneSaves(field, field.words('P'));
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
    // The phone saved last, and here nothing of the person's own is left to set against it.
    if (asked()) expect(questions()).toMatchObject({ mine: [field.opening], saved: [field.words('P')] });
    else {
      expect(shown(field)).toBe(field.words('P'));
      expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
    }
    expect(await stored(stand, field)).toBe(field.words('P'));
  });

  it('keeps B typed while the comparison is already on the screen', async () => {
    await reachComparison(field);
    expect(questions()).toMatchObject({ mine: [field.words('B')], saved: [field.words('P')] });
    type(field, field.words('C'));
    await stand.settle(100);
    const compared = questions();
    await answer(stand, 'keep');
    expect(compared.mine).toEqual([field.words('C')]);
    expect(shown(field)).toBe(field.words('C'));
    expect(await stored(stand, field)).toBe(field.words('C'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('keeps the neighbouring field the person changed while the comparison was on the screen', async () => {
    const neighbour = fields.find(other => other !== field)!;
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
    expect(questions()).toMatchObject({ mine: [field.words('B')], saved: [field.words('P')] });
    await phoneSaves(field, field.words('Q'));
    await stand.settle(100);
    const atClick = questions();
    if (asked() || screen.queryAllByRole('button', { name: /freshness\.conflictKeepMine|dataSync\.useLocalVersion/ }).length) await answer(stand, 'keep');
    await finish(stand);
    // The button may keep B over Q only when Q was on the screen when it was pressed.
    if (!atClick.saved.includes(field.words('Q'))) expect(await stored(stand, field)).toBe(field.words('Q'));
  });
});

describe('council page: both fields wait for a decision, each is compared on its own', () => {
  async function reachSeveral() {
    await open();
    for (const field of fields) { type(field, field.words('A')); await stand.settle(1600); type(field, field.words('B')); await stand.settle(1600); }
    for (const field of fields) await phoneSaves(field, field.words('P'));
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
  }
  async function walk(choose: (step: number) => 'keep' | 'take') {
    const steps: { mine: (string | null)[]; saved: (string | null)[] }[] = [];
    for (let step = 0; step < 6; step += 1) {
      // A field saved separately waits as unsent words of its own. Restoring them raises the same question about that field.
      const copies = screen.queryByRole('combobox', { name: 'dataSync.recoveryLabel' }) as HTMLSelectElement | null;
      if (!asked() && copies) {
        await act(async () => { fireEvent.change(copies, { target: { value: copies.options[copies.options.length - 1].value } }); });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' })); });
        await finish(stand);
      }
      if (!asked()) break;
      const { mine, saved } = questions();
      steps.push({ mine, saved });
      await answer(stand, choose(step));
    }
    return steps;
  }
  it('shows B and P in every step, and keeping every one saves B in every field', async () => {
    await reachSeveral();
    const steps = await walk(() => 'keep');
    expect(steps.flatMap(step => step.mine).sort()).toEqual(fields.map(field => field.words('B')).sort());
    expect(steps.flatMap(step => step.saved).sort()).toEqual(fields.map(field => field.words('P')).sort());
    for (const field of fields) expect(await stored(stand, field)).toBe(field.words('B'));
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('takes the saved words in the first step and keeps B in the other', async () => {
    await reachSeveral();
    const steps = await walk(step => step === 0 ? 'take' : 'keep');
    expect(steps).toHaveLength(2);
    const taken = fields.filter(field => steps[0].saved.includes(field.words('P')));
    expect(taken).toHaveLength(1);
    for (const field of fields) expect(await stored(stand, field)).toBe(field === taken[0] ? field.words('P') : field.words('B'));
    expect(asked()).toBe(false);
  });
});

describe('council section kind: only two values exist', () => {
  const choose = (kind: 'decision' | 'info') => act(() => { fireEvent.click(screen.getByTestId(`council-kind-${kind}`)); });
  const kindOnServer = async () => ((await stand.world.snapshot(resource)).value!.topics as any[])[0].kind;
  const phoneChoosesInfo = () => stand.phoneSaves(value => ({ ...value, topics: (value.topics as any[]).map(topic => ({ ...topic, kind: 'info' })) }));

  it('asks nothing when both devices chose the same kind', async () => {
    await open();
    choose('info');
    await stand.settle(1600);
    await phoneChoosesInfo();
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
    expect(asked()).toBe(false);
    expect(await kindOnServer()).toBe('info');
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('shows the chosen kind and the saved kind, and keeps the kind chosen last (info, then decision again; the phone chose info)', async () => {
    await open();
    choose('info');
    await stand.settle(1600);
    choose('decision');
    await stand.settle(1600);
    await phoneChoosesInfo();
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
    if (asked()) {
      expect(questions()).toMatchObject({ mine: ['council.topic.kindDecision'], saved: ['council.topic.kindInfo'] });
      await answer(stand, 'keep');
    }
    expect(await kindOnServer()).toBe('decision');
    expect(screen.getByTestId('council-kind-decision')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('council-kind-info')).toHaveAttribute('aria-pressed', 'false');
    expect(asked()).toBe(false);
    expect(await unsent(stand)).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });
});
