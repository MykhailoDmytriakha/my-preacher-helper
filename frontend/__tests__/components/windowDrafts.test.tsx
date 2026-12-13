import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import FeedbackModal from '@/components/navigation/FeedbackModal';
import AddUpdateModal from '@/components/prayer/AddUpdateModal';
import CreatePrayerModal from '@/components/prayer/CreatePrayerModal';
import MarkAnsweredModal from '@/components/prayer/MarkAnsweredModal';
import { GroupDialog, NewQuestionDialog, NewThemeDialog } from '@/components/hardQuestions/dialogs';
import { NewBasisDialog } from '@/components/hardQuestions/themeForms';
import { buildLibrary } from '@/utils/hardQuestions';
import { draftKey, saveDraft } from '@/utils/durableDraft';
import { persistedWrite } from '@/utils/recoverableWrite';

let mockUid: string | null = 'u1';
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: mockUid ? { uid: mockUid } : null, loading: false }) }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/hooks/useTextDictation', () => ({ useTextDictation: () => ({ isProcessing: false, isRecording: false, error: null, accept: jest.fn(), start: jest.fn(), stop: jest.fn(), blockedLabelKey: undefined, recordingContext: undefined }) }));

const WORDS = 'Words that a person typed and has not sent';
const library = buildLibrary([], []);
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
const typeInto = (field: Element | null, value: string) => { fireEvent.change(field as HTMLElement, { target: { value } }); };
const draftsInStorage = () => Object.keys(localStorage);

interface Window {
  name: string;
  /** What the window needs to be shown; `submit` is how the write ends. */
  show: (submit: () => Promise<unknown>, onClose: () => void) => React.ReactElement;
  type: () => void;
  field: () => string;
  press: () => Promise<void>;
}
const pressSubmit = async (name: RegExp | string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const pressForm = async () => { await act(async () => { fireEvent.submit(document.querySelector('form')!); }); };

const windows: Window[] = [
  { name: 'answer of a prayer', show: (submit, onClose) => <MarkAnsweredModal prayerId="p1" onClose={onClose} onSubmit={() => persistedWrite(submit())} />,
    type: () => typeInto(screen.getByLabelText('prayer.markAnswered.placeholder'), WORDS), field: () => (screen.getByLabelText('prayer.markAnswered.placeholder') as HTMLTextAreaElement).value,
    press: () => pressSubmit('prayer.markAnswered.submit') },
  { name: 'update of a prayer', show: (submit, onClose) => <AddUpdateModal prayerId="p1" onClose={onClose} onSubmit={() => persistedWrite(submit())} />,
    type: () => typeInto(screen.getByLabelText('prayer.update.placeholder'), WORDS), field: () => (screen.getByLabelText('prayer.update.placeholder') as HTMLTextAreaElement).value,
    press: () => pressForm() },
  { name: 'new prayer', show: (submit, onClose) => <CreatePrayerModal onClose={onClose} onSubmit={() => persistedWrite(submit())} />,
    type: () => typeInto(screen.getByPlaceholderText('prayer.create.titlePlaceholder'), WORDS), field: () => (screen.getByPlaceholderText('prayer.create.titlePlaceholder') as HTMLTextAreaElement).value,
    press: () => pressForm() },
  { name: 'feedback form', show: (submit, onClose) => <FeedbackModal isOpen onClose={onClose} onSubmit={async () => { await submit(); return true; }} />,
    type: () => typeInto(screen.getByPlaceholderText('feedback.messagePlaceholder'), WORDS), field: () => (screen.getByPlaceholderText('feedback.messagePlaceholder') as HTMLTextAreaElement).value,
    press: () => pressForm() },
  { name: 'new question', show: (submit, onClose) => <NewQuestionDialog library={library} onClose={onClose} onCreate={async () => { try { await submit(); } catch { return false; } }} />,
    type: () => typeInto(document.getElementById('hq-new-question'), WORDS), field: () => (document.getElementById('hq-new-question') as HTMLTextAreaElement).value,
    press: () => pressForm() },
  { name: 'new basis', show: (submit, onClose) => <NewBasisDialog themeId="t1" onClose={onClose} onCreate={async () => { try { await submit(); } catch { return false; } }} />,
    type: () => {
      typeInto(document.querySelector('[role=dialog] input:not([type=hidden])'), WORDS);
      typeInto(screen.getByPlaceholderText('hardQuestions.question.scripturePlaceholder'), 'John 3:16');
      fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.list.add' }));
    },
    field: () => (document.querySelector('[role=dialog] input:not([type=hidden])') as HTMLInputElement).value, press: () => pressForm() },
  { name: 'new theme', show: (submit, onClose) => <NewThemeDialog onClose={onClose} onCreate={async () => { try { await submit(); } catch { return false; } }} />,
    type: () => typeInto(document.getElementById('hq-theme-title'), WORDS), field: () => (document.getElementById('hq-theme-title') as HTMLInputElement).value, press: () => pressForm() },
  { name: 'new group', show: (submit, onClose) => <GroupDialog themeId="t1" onClose={onClose} onSave={async () => { try { await submit(); } catch { return false; } }} />,
    type: () => typeInto(document.getElementById('hq-group-title'), WORDS), field: () => (document.getElementById('hq-group-title') as HTMLInputElement).value, press: () => pressForm() },
];

beforeEach(() => { localStorage.clear(); mockUid = 'u1'; });

describe.each(windows)('window: $name', win => {
  it('asks before Escape closes it with words in it, and removes the kept words only when the person agrees', async () => {
    const onClose = jest.fn();
    render(win.show(async () => undefined, onClose));
    win.type();
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    const confirm = screen.getByRole('button', { name: /confirm$/ });
    await act(async () => { fireEvent.click(confirm); });
    await settle();
    expect(onClose).toHaveBeenCalled();
  });

  it('after a reload the words are offered, restored by the button, written, and then not offered again', async () => {
    const first = render(win.show(async () => undefined, jest.fn()));
    win.type();
    await settle();
    first.unmount();
    expect(draftsInStorage().length).toBeGreaterThan(0);

    const second = render(win.show(async () => undefined, jest.fn()));
    expect(await screen.findByText('unsavedDraft.title')).toBeInTheDocument();
    expect(win.field()).toBe('');                       // never put into the field by itself
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
    await waitFor(() => expect(win.field()).toContain(WORDS.slice(0, 12)));
    await win.press();
    await settle();
    await waitFor(() => expect(draftsInStorage()).toEqual([]));

    second.unmount();
    render(win.show(async () => undefined, jest.fn()));
    await settle();
    expect(screen.queryByText('unsavedDraft.title')).toBeNull();
  });

  it('keeps the words offered when the write is refused', async () => {
    const first = render(win.show(async () => { throw new Error('refused'); }, jest.fn()));
    win.type();
    await settle();
    await win.press().catch(() => undefined);
    await settle();
    first.unmount();
    render(win.show(async () => undefined, jest.fn()));
    expect(await screen.findByText('unsavedDraft.title')).toBeInTheDocument();
  });

  it('never offers one account the words of another, and offers them back to the first', async () => {
    const first = render(win.show(async () => undefined, jest.fn()));
    win.type();
    await settle();
    first.unmount();
    mockUid = null;
    const signedOut = render(win.show(async () => undefined, jest.fn()));
    await settle();
    expect(screen.queryByText('unsavedDraft.title')).toBeNull();
    signedOut.unmount();
    mockUid = 'u2';
    const other = render(win.show(async () => undefined, jest.fn()));
    await settle();
    expect(screen.queryByText('unsavedDraft.title')).toBeNull();
    other.unmount();
    mockUid = 'u1';
    render(win.show(async () => undefined, jest.fn()));
    expect(await screen.findByText('unsavedDraft.title')).toBeInTheDocument();
  });
});

describe('the offer itself', () => {
  const answer = (onClose = jest.fn()) => <MarkAnsweredModal prayerId="p1" onClose={onClose} onSubmit={() => persistedWrite(Promise.resolve())} />;
  const field = () => screen.getByLabelText('prayer.markAnswered.placeholder') as HTMLTextAreaElement;

  it('never replaces what is typed now: the question comes first, and «no» leaves the words as they are', async () => {
    const first = render(answer());
    typeInto(field(), WORDS);
    await settle();
    first.unmount();
    render(answer());
    typeInto(field(), 'Something else typed now');
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'unsavedDraft.restore' })); });
    expect(field().value).toBe('Something else typed now');
    const no = screen.getByRole('button', { name: /keep$/ });
    await act(async () => { fireEvent.click(no); });
    expect(field().value).toBe('Something else typed now');
    expect(screen.getByText('unsavedDraft.title')).toBeInTheDocument();
  });

  it('with two tabs the later one is offered, and nothing is merged', async () => {
    const tabA = render(answer());
    const fieldA = field();
    typeInto(fieldA, 'Words of the first tab');
    await settle();
    const tabB = render(answer());
    const fieldB = screen.getAllByLabelText('prayer.markAnswered.placeholder').find(element => element !== fieldA) as HTMLTextAreaElement;
    typeInto(fieldB, 'Words of the later tab');
    await settle();
    tabA.unmount();
    tabB.unmount();
    render(answer());
    const preview = await screen.findByText(/Words of the (first|later) tab/);
    expect(preview).toHaveTextContent('Words of the later tab');
    expect(preview).not.toHaveTextContent('first tab');
  });

  it('says that pictures were not kept when the letter had some', async () => {
    saveDraft(draftKey('u1', 'feedback', 'window:feedback', 'w'), { text: 'A letter', type: 'bug', hadImages: true });
    render(<FeedbackModal isOpen onClose={jest.fn()} onSubmit={async () => true} />);
    expect(await screen.findByText('unsavedDraft.picturesNotKept')).toBeInTheDocument();
    expect(screen.getByText('A letter')).toBeInTheDocument();
  });
});
