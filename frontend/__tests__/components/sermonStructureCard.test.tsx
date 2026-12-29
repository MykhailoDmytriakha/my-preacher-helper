import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';

import SermonStructureCard from '@/components/sermon/SermonStructureCard';
import { askSermonStructure } from '@/services/sermonStructure.service';
import { captureOutlinePlanChange, type OutlinePlanChange } from '@/utils/outlinePointRemoval';

import type { Sermon, SermonOutline } from '@/models/models';
import type { SermonStructure } from '@/utils/sermonStructure';

/** The window «Структура проповеди»: the whole structure at one glance, changed by words, accepted into the sermon. */
const mockDictate: { onText?: (text: string) => void } = {};
let mockDictation: Record<string, unknown>;
let mockBlocked = false;
let mockOffline = false;
const mockWriter = { changeOutlinePlan: jest.fn<Promise<OutlinePlanChange | undefined>, [(current: Sermon) => SermonOutline]>(), restoreOutlinePlanChange: jest.fn(() => Promise.resolve(true)) };
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: (options: { onText: (text: string) => void }) => { mockDictate.onText = options.onText; return mockDictation; } }));
jest.mock('@/components/FocusRecorderButton', () => ({ FocusRecorderButton: () => <button type="button">mic</button> }));
let mockTakes: unknown[] = [];
jest.mock('@/hooks/useRecordingDrafts', () => ({ useRecordingDrafts: () => ({ drafts: mockTakes }) }));
jest.mock('@/components/audio-recorder/RecordingDraftBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => ({ aiBlocked: mockBlocked }) }));
jest.mock('@/components/sermon/structureWriter', () => ({ useStructureWriter: () => mockWriter }));
jest.mock('@/services/sermonStructure.service', () => ({ askSermonStructure: jest.fn() }));
jest.mock('@/utils/connectivity', () => ({ ...jest.requireActual('@/utils/connectivity'), isKnownOffline: () => mockOffline }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(() => 'offer'), error: jest.fn(), info: jest.fn(), dismiss: jest.fn() } }));

const point = (name: string, ...subPoints: string[]) => ({ name, subPoints });
const first: SermonStructure = { introduction: [point('Народ во тьме')], main: [point('Увидел', 'Павел у Дамаска', 'Завеса'), point('Пошёл', 'Столб огненный', 'Свет и истина')], conclusion: [point('Молитва о свете')] };
const second: SermonStructure = { ...first, main: [point('Пришёл', 'Павел у Дамаска', 'Люди'), point('Вышел', 'Дела', 'Люди вокруг')] };
const empty: SermonOutline = { introduction: [], main: [], conclusion: [] };
const thought = (id: string, date: string, more = {}) => ({ id, text: `thought ${id}`, tags: [], date, ...more });
const sermon = { id: 'sermon-1', userId: 'owner', title: 'Свет', verse: 'Ис 9:2', date: '', outline: empty,
  thoughts: [thought('b', '2026-12-27T06:00'), thought('a', '2026-12-27T05:00'), thought('c', '2026-12-27T07:00')] } as unknown as Sermon;

const acknowledge = jest.fn();
const answer = (structure: SermonStructure) => ({ structure, acknowledge });
const asked = () => jest.mocked(askSermonStructure).mock.calls;
const OF = 'structure.overview.';
const shown = () => within(screen.getByTestId('structure-road')).getAllByRole('textbox').map(field => (field as HTMLTextAreaElement).value);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name: `${OF}${name}` }));
const versions = () => within(screen.getByTestId('structure-rounds')).getAllByRole('button');
const words = () => screen.getByRole('textbox', { name: `${OF}placeholder` });
const openFirst = async (over: Partial<Sermon> = {}) => {
  const view = render(<SermonStructureCard sermon={{ ...sermon, ...over }} />);
  press('build');
  await screen.findByTestId('structure-road');
  return view;
};
const change = async (said: string) => { fireEvent.change(words(), { target: { value: said } }); await act(async () => press('send')); };

let written: SermonOutline | undefined;
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  written = undefined;
  mockBlocked = false;
  mockOffline = false;
  mockTakes = [];
  mockDictation = { recordingKey: 'k', isProcessing: false, isRecording: false, inWork: 0, error: null, shownDraftIds: [], accept: jest.fn(() => Promise.resolve()), transcriptionBlocked: false };
  jest.mocked(askSermonStructure).mockReset().mockResolvedValueOnce(answer(first)).mockResolvedValueOnce(answer(second));
  mockWriter.changeOutlinePlan.mockImplementation(async plan => { written = plan(sermon); return captureOutlinePlanChange(sermon, written); });
});

it('opens on the whole structure of his thoughts, in the order they came, without asking anything first', async () => {
  await openFirst();
  expect(asked()[0]).toEqual(['sermon-1', { title: 'Свет', verse: 'Ис 9:2', thoughts: ['thought a', 'thought b', 'thought c'], present: null, earlier: [], edit: null }, { recoverOnly: false }]);
  expect(shown()).toEqual(['Народ во тьме', 'Увидел', 'Павел у Дамаска', 'Завеса', 'Пошёл', 'Столб огненный', 'Свет и истина', 'Молитва о свете']);
  expect(acknowledge).toHaveBeenCalledTimes(1);
  expect(mockWriter.changeOutlinePlan).not.toHaveBeenCalled();
});

it('is rebuilt by what he says, marks what is new, and any earlier structure is there again', async () => {
  await openFirst();
  act(() => mockDictate.onText?.('Пусть идёт сам свет.'));
  await act(async () => press('send'));
  expect(asked()[1][1]).toMatchObject({ present: first, earlier: [], edit: 'Пусть идёт сам свет.' });
  expect(shown()).toContain('Вышел');
  expect(words()).toHaveValue('');
  expect(screen.getByText('«Пусть идёт сам свет.»')).toBeInTheDocument();
  const fresh = within(screen.getByTestId('structure-road')).getAllByRole('textbox').filter(field => field.dataset.fresh);
  expect(fresh.map(field => (field as HTMLTextAreaElement).value)).toEqual(['Пришёл', 'Люди', 'Вышел', 'Дела', 'Люди вокруг']);
  press('previous');
  expect(shown()).toContain('Увидел');
  // The list holds everything he asked for: a press brings back the structure those words gave.
  expect(versions().map(version => version.textContent)).toEqual([`${OF}first${OF}version`, `Пусть идёт сам свет.${OF}version`]);
  expect(versions()[0]).toHaveAttribute('aria-current', 'true');
  fireEvent.click(versions()[1]);
  expect(shown()).toContain('Вышел');
  expect(versions()[1]).toHaveAttribute('aria-current', 'true');
  fireEvent.click(versions()[0]);
  // Said over the first structure, the words of the road he has left are not told to the model.
  jest.mocked(askSermonStructure).mockResolvedValueOnce(answer(second));
  await change('Иначе');
  expect(asked()[2][1]).toMatchObject({ present: first, earlier: [], edit: 'Иначе' });
});

it('puts one word right by hand, tells the model the word as it stands, and accepts it into the sermon', async () => {
  await openFirst();
  fireEvent.change(screen.getByDisplayValue('Завеса'), { target: { value: 'савл на дороге' } });
  await act(async () => press('accept'));
  expect(written?.main.map(({ text, subPoints }) => [text, subPoints?.map(sub => sub.text)])).toEqual([['Увидел', ['Павел у Дамаска', 'Савл на дороге']], ['Пошёл', ['Столб огненный', 'Свет и истина']]]);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledWith(`${OF}accepted`, expect.objectContaining({ action: expect.anything() }));
});

it('takes the accepted structure back whole', async () => {
  await openFirst();
  await act(async () => press('accept'));
  const offer = jest.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
  await act(async () => offer.action.onClick());
  expect(mockWriter.restoreOutlinePlanChange).toHaveBeenCalled();
});

it('keeps his words in the field when the change did not work out, and says so', async () => {
  await openFirst();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.mocked(askSermonStructure).mockReset().mockRejectedValueOnce(new Error('no'));
  await change('короче');
  expect(words()).toHaveValue('короче');
  expect(screen.getByRole('alert')).toHaveTextContent(`${OF}editFailed`);
  expect(shown()).toContain('Увидел');
});

it('says that nothing changed instead of showing the same structure as a new one', async () => {
  await openFirst();
  jest.mocked(askSermonStructure).mockReset().mockResolvedValueOnce(answer(first));
  await change('ничего');
  expect(screen.getByRole('alert')).toHaveTextContent(`${OF}same`);
  expect(screen.queryByRole('button', { name: `${OF}previous` })).not.toBeInTheDocument();
});

it('offers to try again when the first structure did not come, and without network says what is needed', async () => {
  mockOffline = true;
  render(<SermonStructureCard sermon={sermon} />);
  press('build');
  expect(screen.getByRole('alert')).toHaveTextContent(`${OF}offline`);
  expect(askSermonStructure).not.toHaveBeenCalled();
  mockOffline = false;
  await act(async () => press('again'));
  expect(shown()).toContain('Увидел');
});

it('is all there when the window is closed and opened again, and after the page is left', async () => {
  const view = await openFirst();
  await change('Пусть идёт сам свет');
  fireEvent.change(words(), { target: { value: 'и ещё' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  press('build');
  expect(shown()).toContain('Вышел');
  expect(words()).toHaveValue('и ещё');
  view.unmount();
  render(<SermonStructureCard sermon={sermon} />);
  press('build');
  await waitFor(() => expect(shown()).toContain('Вышел'));
  expect(words()).toHaveValue('и ещё');
  expect(askSermonStructure).toHaveBeenCalledTimes(2);
});

it('leaves an answer that came to a left page with the server, for the next time it is asked', async () => {
  let give: (value: ReturnType<typeof answer>) => void = () => undefined;
  jest.mocked(askSermonStructure).mockReset().mockReturnValueOnce(new Promise(resolve => { give = resolve; }));
  const view = render(<SermonStructureCard sermon={sermon} />);
  press('build');
  view.unmount();
  await act(async () => give(answer(first)));
  expect(acknowledge).not.toHaveBeenCalled();
});

it('opens a structure that stands in the sermon as it is, without a request', () => {
  const own: SermonOutline = { ...empty, main: [{ id: 'p', text: 'Свой пункт', subPoints: [{ id: 's', text: 'Свой подпункт', position: 1 }] }] };
  render(<SermonStructureCard sermon={{ ...sermon, outline: own }} />);
  press('open');
  expect(shown()).toEqual(['Свой пункт', 'Свой подпункт']);
  expect(versions()[0]).toHaveTextContent(`${OF}own`);
  expect(askSermonStructure).not.toHaveBeenCalled();
});

it.each<[string, Partial<Sermon>]>([
  ['a thought lies under a point', { outline: { ...empty, main: [{ id: 'p', text: 'P' }] }, thoughts: [...sermon.thoughts, thought('d', '2026-12-27T08:00', { outlinePointId: 'p' })] as Sermon['thoughts'] }],
  ['there are too few thoughts to hold a road', { thoughts: sermon.thoughts.slice(0, 2) }],
])('is not offered when %s', (_name, over) => {
  render(<SermonStructureCard sermon={{ ...sermon, ...over }} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('says that the month’s allowance is spent, and asks only for an answer already paid for', async () => {
  mockBlocked = true;
  jest.mocked(askSermonStructure).mockReset().mockRejectedValue(Object.assign(new Error('none kept'), { code: 'ai-result-unavailable' }));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  render(<SermonStructureCard sermon={sermon} />);
  await act(async () => press('build'));
  expect(screen.getByRole('alert')).toHaveTextContent('settings.usage.aiUsageExhausted');
  expect(asked()[0][2]).toEqual({ recoverOnly: true });
});

const own = (...ids: string[]): SermonOutline => ({ ...empty, main: ids.map(id => ({ id, text: `point ${id}` })) });
it('takes only the points he saw when he opened the window, and only while nothing lies under them', async () => {
  await openFirst();
  // Meanwhile another device gave the sermon a point, and put a thought under the one he had not seen either.
  await act(async () => press('accept'));
  const plan = mockWriter.changeOutlinePlan.mock.calls[0][0];
  expect(plan({ ...sermon, outline: own('new') }).main.map(({ text }) => text)).toEqual(['point new', 'Увидел', 'Пошёл']);
});

it('leaves a point he saw that was given a thought while the window stood open', async () => {
  const view = render(<SermonStructureCard sermon={{ ...sermon, outline: own('a', 'b') }} />);
  press('open');
  await change('Иначе');
  await act(async () => press('accept'));
  const plan = mockWriter.changeOutlinePlan.mock.calls[0][0];
  const used = { ...sermon, outline: own('a', 'b'), thoughts: [...sermon.thoughts, thought('d', '2026-12-27T08:00', { outlinePointId: 'b' })] } as unknown as Sermon;
  expect(plan(used).main.map(({ text }) => text)).toEqual(['point b', 'Увидел', 'Пошёл']);
  view.unmount();
});

it('cannot be accepted once something lies under the points, and says why; the talk stays', async () => {
  const view = await openFirst();
  const used = { ...sermon, outline: own('a'), thoughts: [...sermon.thoughts, thought('d', '2026-12-27T08:00', { outlinePointId: 'a' })] } as unknown as Sermon;
  view.rerender(<SermonStructureCard sermon={used} />);
  expect(screen.getByRole('button', { name: `${OF}accept` })).toBeDisabled();
  expect(screen.getByText(`${OF}inUse`)).toBeInTheDocument();
  expect(shown()).toContain('Увидел');
});

it('keeps the versions and the unsent words after a structure is accepted and the page is left', async () => {
  const view = await openFirst();
  await change('Пусть идёт сам свет');
  fireEvent.change(words(), { target: { value: 'и ещё' } });
  await act(async () => press('accept'));
  view.unmount();
  const accepted = { ...sermon, outline: written } as Sermon;
  render(<SermonStructureCard sermon={accepted} />);
  press('open');
  await waitFor(() => expect(words()).toHaveValue('и ещё'));
  expect(versions()).toHaveLength(2);
});

it('opens where the waiting words were said, not on the points of the sermon', async () => {
  const mine = { ...sermon, outline: own('a') } as Sermon;
  render(<SermonStructureCard sermon={mine} />);
  press('open');
  await change('Иначе');
  fireEvent.change(words(), { target: { value: 'и короче' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  press('open');
  expect(shown()).toContain('Увидел');
  fireEvent.change(words(), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  press('open');
  expect(shown()).toEqual(['point a']);
});

it('keeps in the field only what was said while the answer was on its way', async () => {
  await openFirst();
  let give: (value: ReturnType<typeof answer>) => void = () => undefined;
  jest.mocked(askSermonStructure).mockReset().mockReturnValueOnce(new Promise(resolve => { give = resolve; }));
  await change('Первое');
  act(() => mockDictate.onText?.('Второе'));
  await act(async () => give(answer(second)));
  expect(words()).toHaveValue('Второе');
});

it('says that the words are too long instead of sending what the server refuses, and cuts nothing', async () => {
  await openFirst();
  act(() => mockDictate.onText?.('слово '.repeat(2100)));
  expect(screen.getByRole('alert')).toHaveTextContent(`${OF}tooLong`);
  expect(screen.getByRole('button', { name: `${OF}send` })).toBeDisabled();
  expect((words() as HTMLTextAreaElement).value.length).toBeGreaterThan(12_000);
});

it('does not close over a recording the device could not keep', async () => {
  mockDictation = { ...mockDictation, onlyHere: true, error: { key: 'audio.draft.saveFailed' } };
  await openFirst();
  expect(screen.getByRole('button', { name: 'common.close' })).toBeDisabled();
  expect(screen.getByRole('button', { name: `${OF}accept` })).toBeDisabled();
});

it('has nothing to accept when every name of the main part is wiped', async () => {
  const mine = { ...sermon, outline: own('a') } as Sermon;
  render(<SermonStructureCard sermon={mine} />);
  press('open');
  fireEvent.change(screen.getByDisplayValue('point a'), { target: { value: ' ' } });
  expect(screen.getByRole('button', { name: `${OF}accept` })).toBeDisabled();
});

it('stays reachable while a recording waits inside, whatever lies under the points', () => {
  mockTakes = [{ id: 'take' }];
  render(<SermonStructureCard sermon={{ ...sermon, thoughts: sermon.thoughts.slice(0, 1) }} />);
  expect(screen.getByRole('button', { name: `${OF}build` })).toBeInTheDocument();
});

it('shows on a phone the whole of what he asked for, when he presses it', async () => {
  await openFirst();
  await change('Пусть идёт сам свет');
  const said = screen.getByRole('button', { name: '«Пусть идёт сам свет»' });
  expect(said).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(said);
  expect(said).toHaveAttribute('aria-expanded', 'true');
});

it('is one button that says what it stands on: the thoughts, the versions that wait, the accepted points', async () => {
  const card = (name: string) => screen.getByRole('button', { name: `${OF}${name}` });
  const view = await openFirst();
  expect(card('build')).toHaveAccessibleDescription(`${OF}waiting`);
  view.unmount();
  localStorage.clear();
  const fresh = render(<SermonStructureCard sermon={sermon} />);
  expect(card('build')).toHaveAccessibleDescription(`${OF}fromThoughts`);
  fresh.unmount();
  render(<SermonStructureCard sermon={{ ...sermon, outline: { ...empty, introduction: [{ id: 'i', text: 'Зачин' }], main: [{ id: 'p', text: 'Встреча со светом' }, { id: 'q', text: 'Путь во свете' }] } }} />);
  expect(card('open')).toHaveAccessibleDescription('Встреча со светом, Путь во свете');
});

it('sends nothing while his words are still being recorded, and says that it listens', async () => {
  mockDictation = { ...mockDictation, isRecording: true };
  await openFirst();
  fireEvent.change(words(), { target: { value: 'короче' } });
  expect(screen.getByRole('button', { name: `${OF}send` })).toBeDisabled();
  expect(words()).toHaveAttribute('placeholder', `${OF}listening`);
});
