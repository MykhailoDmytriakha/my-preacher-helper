import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React, { useState } from 'react';

import { NewQuestionDialog } from '@/components/hardQuestions/dialogs';
import { useWindowDraft } from '@/hooks/useWindowDraft';
import { buildLibrary } from '@/utils/hardQuestions';

let mockUid: string | null = 'u1';

jest.mock('@/providers/AuthProvider', () => ({
  useAuth: () => ({ user: mockUid ? { uid: mockUid } : null, loading: false }),
}));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
const typeInto = (field: Element | null, value: string) => { fireEvent.change(field as HTMLElement, { target: { value } }); };
const draftsInStorage = () => Object.keys(localStorage).filter(k => k.includes('draft'));

beforeEach(() => {
  localStorage.clear();
  mockUid = 'u1';
});

function DraftHarness({ record, initial = '' }: { record: string; initial?: string }) {
  const [text, setText] = useState(initial);
  const draft = useWindowDraft({ place: 'test-window', record, value: { text }, opening: { text: initial } });
  return (
    <div>
      <input aria-label="draft-input" value={text} onChange={e => setText(e.target.value)} />
      {draft.offered && (
        <div data-testid="offered">
          <span>{draft.offered.text}</span>
          <button type="button" onClick={() => draft.restore(w => setText(w.text))}>restore-btn</button>
          <button type="button" onClick={draft.discard}>discard-btn</button>
        </div>
      )}
      {draft.dialog}
      <button type="button" onClick={() => draft.saved({ text })}>save-btn</button>
      <button type="button" onClick={() => draft.forget()}>forget-btn</button>
    </div>
  );
}

describe('a window never lets go of what belongs to another record, and keeps the choice of the person', () => {
  it('words restored for one record stay when the window turns to another record or account', async () => {
    // Session 1: User A leaves an unsaved draft on record-A
    const seed = render(<DraftHarness record="record-A" />);
    typeInto(screen.getByLabelText('draft-input'), 'Record A private words');
    await settle();
    seed.unmount();
    const recordADraftKeys = draftsInStorage();
    expect(recordADraftKeys).toHaveLength(1);

    // Session 2: Open on record-A, click Restore (populates retireRestored.current for record-A),
    // then switch record -> record-B (or account u1 -> u2) without saving or discarding record-A.
    const view = render(<DraftHarness record="record-A" />);
    expect(screen.getByText('Record A private words')).toBeInTheDocument();
    fireEvent.click(screen.getByText('restore-btn'));
    expect(screen.getByLabelText('draft-input')).toHaveValue('Record A private words');

    // Now the component switches to record-B (e.g. parent swaps target without key) and cancels/forgets record-B.
    view.rerender(<DraftHarness record="record-B" />);
    fireEvent.click(screen.getByText('forget-btn'));
    view.unmount();

    // Record A's words were NEVER written or dropped — its draft MUST still be in storage!
    expect(localStorage.getItem(recordADraftKeys[0])).not.toBeNull();
  });

  it('a typed group name is back when another theme is chosen', async () => {
    const theme1 = { id: 'theme-1', userId: 'u1', title: 'Theme 1', groups: [], rank: 1000, createdAt: '2026-12-01', updatedAt: '2026-12-01' };
    const theme2 = { id: 'theme-2', userId: 'u1', title: 'Theme 2', groups: [], rank: 1000, createdAt: '2026-12-01', updatedAt: '2026-12-01' };
    const libBoth = buildLibrary([theme1, theme2], []);
    const libOnly2 = buildLibrary([theme2], []);

    const { rerender } = render(
      <NewQuestionDialog library={libBoth} initialThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />
    );
    typeInto(screen.getByLabelText('hardQuestions.dialogs.asked'), 'Why do bad things happen?');
    fireEvent.change(screen.getByLabelText('hardQuestions.dialogs.group'), { target: { value: '+new-group' } });
    typeInto(screen.getByPlaceholderText('hardQuestions.dialogs.newGroupPlaceholder'), 'Theodicy group');
    await settle();

    // Another device deletes Theme 1 while the window is open
    rerender(
      <NewQuestionDialog library={libOnly2} initialThemeId="theme-1" goneThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />
    );
    await settle();

    // The comment at dialogs.tsx:140 says: "A group name typed here stays: it is offered again as soon as another theme is chosen."
    // Now the user chooses Theme 2!
    fireEvent.change(screen.getByLabelText('hardQuestions.dialogs.theme'), { target: { value: 'theme-2' } });
    await settle();

    // The typed group name MUST reappear in the group input under Theme 2 (not be erased by PlacePicker onChange!)
    const groupInput = screen.queryByPlaceholderText('hardQuestions.dialogs.newGroupPlaceholder') as HTMLInputElement | null;
    expect(groupInput).not.toBeNull();
    expect(groupInput?.value).toBe('Theodicy group');
  });

  it('an untouched window restores without a question, also a choice without a theme', async () => {
    const theme1 = { id: 'theme-1', userId: 'u1', title: 'Theme 1', groups: [], rank: 1000, createdAt: '2026-12-01', updatedAt: '2026-12-01' };
    const theme2 = { id: 'theme-2', userId: 'u1', title: 'Theme 2', groups: [], rank: 1000, createdAt: '2026-12-01', updatedAt: '2026-12-01' };
    const libBoth = buildLibrary([theme1, theme2], []);
    const libOnly2 = buildLibrary([theme2], []);

    // Part 1: Seed a draft where user opened on theme-1 and explicitly chose "Without theme" ('')
    const seed = render(<NewQuestionDialog library={libBoth} initialThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />);
    typeInto(screen.getByLabelText('hardQuestions.dialogs.asked'), 'General question');
    fireEvent.change(screen.getByLabelText('hardQuestions.dialogs.theme'), { target: { value: '' } });
    await settle();
    seed.unmount();

    // Reopen on theme-1 (still exists) and click Restore: theme select MUST restore to '' ("Without theme")!
    const reopened = render(<NewQuestionDialog library={libBoth} initialThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' }));
    const restoredTheme = (screen.getByLabelText('hardQuestions.dialogs.theme') as HTMLSelectElement).value;
    reopened.unmount();

    // Part 2: Seed a draft on theme-1; reopen untouched on theme-1, then theme-1 disappears (goneThemeId = 'theme-1').
    localStorage.clear();
    const seed2 = render(<NewQuestionDialog library={libBoth} initialThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />);
    typeInto(screen.getByLabelText('hardQuestions.dialogs.asked'), 'Saved question');
    await settle();
    seed2.unmount();

    const untouched = render(<NewQuestionDialog library={libBoth} initialThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />);
    // Theme 1 is deleted on another device while window is untouched
    untouched.rerender(<NewQuestionDialog library={libOnly2} initialThemeId="theme-1" goneThemeId="theme-1" onClose={jest.fn()} onCreate={jest.fn()} />);
    // User typed NOTHING -> clicking Restore MUST apply directly without popping "Replace what you typed?"!
    fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' }));
    const spuriousPrompt = Boolean(screen.queryByRole('button', { name: 'common.discardChanges.confirm' }));
    const restoredTitle = (screen.getByLabelText('hardQuestions.dialogs.asked') as HTMLTextAreaElement).value;
    expect({ restoredTheme, spuriousPrompt, restoredTitle }).toEqual({
      restoredTheme: '',
      spuriousPrompt: false,
      restoredTitle: 'Saved question',
    });
  });
});
