import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React, { useState } from 'react';

import PrayerPage from '@/(pages)/(private)/prayers/page';
import { NewQuestionDialog, NewThemeDialog } from '@/components/hardQuestions/dialogs';
import FeedbackModal from '@/components/navigation/FeedbackModal';
import MarkAnsweredModal from '@/components/prayer/MarkAnsweredModal';
import { buildLibrary } from '@/utils/hardQuestions';
import { persistedWrite } from '@/utils/recoverableWrite';
import { deferred } from '@test-utils/deferred';

let mockUid: string | null = 'u1';
const mockUsePrayerRequests = jest.fn();

jest.mock('@/providers/AuthProvider', () => ({
  useAuth: () => ({ user: mockUid ? { uid: mockUid } : null, loading: false }),
}));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/hooks/useTextDictation', () => ({
  useTextDictation: () => ({
    isProcessing: false,
    isRecording: false,
    error: null,
    accept: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    blockedLabelKey: undefined,
    recordingContext: undefined,
  }),
}));
jest.mock('@headlessui/react', () => {
  const ReactMod = require('react');
  return {
    Popover: ({ children }: any) => <div>{typeof children === 'function' ? children({ open: false }) : children}</div>,
    PopoverButton: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    PopoverPanel: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    Transition: ({ children }: any) => <>{children}</>,
  };
});
jest.mock('nuqs', () => {
  const ReactMod = require('react');
  return {
    useQueryState: (_key: string, options: { defaultValue: string }) => {
      const [value, setValue] = ReactMod.useState(options.defaultValue);
      return [value, (next: string) => { setValue(next); return Promise.resolve(next); }];
    },
  };
});
jest.mock('@/hooks/usePrayerRequests', () => ({
  usePrayerRequests: (...args: unknown[]) => ({
    observeTitle: () => undefined,
    observeText: () => undefined,
    observeTagBasis: () => ({ generation: 'prayer', revision: 1 }),
    observeStatus: () => undefined,
    ...mockUsePrayerRequests(...args),
  }),
}));
jest.mock('@/components/prayer/PrayerRequestCard', () => {
  return ({ prayer, onSetStatus }: any) => (
    <div data-testid={`prayer-card-${prayer.id}`}>
      <span>{prayer.title}</span>
      <button onClick={() => onSetStatus(prayer.id, 'answered')}>set-answered-{prayer.id}</button>
    </div>
  );
});

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 320)); });
const typeInto = (field: Element | null, value: string) => { fireEvent.change(field as HTMLElement, { target: { value } }); };
const draftsInStorage = () => Object.keys(localStorage).filter(k => k.includes('draft'));

beforeEach(() => {
  localStorage.clear();
  mockUid = 'u1';
  mockUsePrayerRequests.mockReset();
});

describe('words kept for a window stay with its record and go when they are written or dropped', () => {
  it('the answer typed for one prayer is not offered on another', async () => {
    const prayers = [
      { id: 'prayer-A', userId: 'u1', title: 'Prayer A', status: 'active', updates: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'prayer-B', userId: 'u1', title: 'Prayer B', status: 'active', updates: [], createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
    ];
    mockUsePrayerRequests.mockReturnValue({
      prayerRequests: prayers,
      isLoading: false,
      readState: 'ready',
      createPrayer: jest.fn(),
      updatePrayer: jest.fn(),
      deletePrayer: jest.fn(),
      addUpdate: jest.fn(),
      setStatus: jest.fn(() => persistedWrite(Promise.resolve())),
      saveConflict: null,
      statusConflict: null,
      resolvingConflict: false,
    });

    const first = render(<PrayerPage />);
    fireEvent.click(screen.getByText('set-answered-prayer-A'));
    typeInto(screen.getByLabelText('prayer.markAnswered.placeholder'), 'Private answer for Prayer A');
    await settle();
    // Simulate reload while modal was open
    first.unmount();

    render(<PrayerPage />);
    // Now user opens Mark Answered on Prayer B — MUST NOT see Prayer A's draft!
    fireEvent.click(screen.getByText('set-answered-prayer-B'));
    await settle();
    expect(screen.queryByText('Private answer for Prayer A')).toBeNull();
    expect(screen.queryByText('unsavedDraft.title')).toBeNull();
  });

  it('a letter that is being sent cannot be closed, and a refused one keeps its words', async () => {
    const inFlight = deferred<boolean>();
    const onClose = jest.fn();
    function Host() {
      const [open, setOpen] = useState(true);
      return (
        <FeedbackModal
          isOpen={open}
          onClose={() => { onClose(); setOpen(false); }}
          onSubmit={() => inFlight.promise}
        />
      );
    }

    const view = render(<Host />);
    typeInto(screen.getByPlaceholderText('feedback.messagePlaceholder'), 'Critical bug details');
    await settle();
    expect(draftsInStorage().length).toBeGreaterThan(0);

    // Start submitting (slow network)
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });

    // While submitting, Escape / ✕ / backdrop must NOT close or ask to forget the draft!
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    const confirmBtn = screen.queryByRole('button', { name: /confirm$/ });
    if (confirmBtn) {
      await act(async () => { fireEvent.click(confirmBtn); });
      await settle();
    }

    // Even if user tried Escape while submitting, modal must NOT have closed and draft must NOT be gone when submit fails!
    await act(async () => {
      inFlight.resolve(false);
      await Promise.resolve();
    });
    await settle();

    expect(onClose).not.toHaveBeenCalled();
    view.unmount();

    // Reload: draft MUST still be offered because submission returned false (refused)!
    render(<FeedbackModal isOpen onClose={jest.fn()} onSubmit={async () => true} />);
    expect(await screen.findByText('Critical bug details')).toBeInTheDocument();
  });

  it('the same words typed again and written are not offered any more', async () => {
    // Session 1: type words and reload -> stored under writer W1
    const first = render(<NewThemeDialog onClose={jest.fn()} onCreate={async () => true} />);
    typeInto(document.getElementById('hq-theme-title'), 'Exact same theme');
    await settle();
    first.unmount();
    expect(draftsInStorage().length).toBe(1);

    // Session 2: open window (W2), ignore Restore banner, type the EXACT same words and Save
    const second = render(<NewThemeDialog onClose={jest.fn()} onCreate={async () => true} />);
    expect(await screen.findByText('Exact same theme')).toBeInTheDocument();
    typeInto(document.getElementById('hq-theme-title'), 'Exact same theme');
    await settle();
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    await settle();
    second.unmount();

    // Session 3: words were just written — they must NOT come back offered again!
    render(<NewThemeDialog onClose={jest.fn()} onCreate={async () => true} />);
    await settle();
    expect(screen.queryByText('unsavedDraft.title')).toBeNull();
    expect(draftsInStorage()).toEqual([]);
  });

  it('restored words that were dropped do not come back', async () => {
    // Session 1: type words and reload -> stored under W1
    const first = render(<NewThemeDialog onClose={jest.fn()} onCreate={async () => true} />);
    typeInto(document.getElementById('hq-theme-title'), 'Drop me cleanly');
    await settle();
    first.unmount();

    // Session 2: user types the same words, clicks Restore (confirms), then clicks Cancel and confirms discard
    function Host() {
      const [open, setOpen] = useState(true);
      return open ? <NewThemeDialog onClose={() => setOpen(false)} onCreate={async () => true} /> : null;
    }
    const second = render(<Host />);
    typeInto(document.getElementById('hq-theme-title'), 'Drop me cleanly');
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'unsavedDraft.restore' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /confirm$/ })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'common.cancel' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /confirm$/ })); });
    await settle();
    second.unmount();

    // Session 3: dropped words must NOT come back!
    render(<NewThemeDialog onClose={jest.fn()} onCreate={async () => true} />);
    await settle();
    expect(screen.queryByText('unsavedDraft.title')).toBeNull();
    expect(draftsInStorage()).toEqual([]);
  });

  it('an untouched question window writes nothing when its theme is deleted elsewhere', async () => {
    const theme = {
      id: 't1',
      userId: 'u1',
      title: 'Theme 1',
      intro: '', rank: 1000,
      groups: [],
      bases: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const library = buildLibrary([theme], []);

    // Part (a): untouched dialog when theme is deleted on another device must NOT leave an empty draft offered on reload
    const untouched = render(
      <NewQuestionDialog library={library} initialThemeId="t1" currentTheme={theme} onClose={jest.fn()} onCreate={async () => true} />,
    );
    untouched.rerender(
      <NewQuestionDialog library={buildLibrary([], [])} initialThemeId="t1" currentTheme={theme} goneThemeId="t1" onClose={jest.fn()} onCreate={async () => true} />,
    );
    await settle();
    untouched.unmount();
    expect(draftsInStorage()).toEqual([]);
  });

  it('a typed group name outlives the theme it was meant for', async () => {
    const theme = {
      id: 't1',
      userId: 'u1',
      title: 'Theme 1',
      intro: '', rank: 1000,
      groups: [],
      bases: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const library = buildLibrary([theme], []);

    const view = render(
      <NewQuestionDialog library={library} initialThemeId="t1" currentTheme={theme} onClose={jest.fn()} onCreate={async () => true} />,
    );
    typeInto(document.getElementById('hq-new-question'), 'Why does suffering happen?');
    // Select "+ New group..." in group dropdown
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[1], { target: { value: '+new-group' } });
    const newGroupInput = screen.getByPlaceholderText('hardQuestions.dialogs.newGroupPlaceholder');
    typeInto(newGroupInput, 'Theodicy group');
    await settle();

    // Another device deletes Theme 1 while user is typing
    view.rerender(
      <NewQuestionDialog library={buildLibrary([], [])} initialThemeId="t1" currentTheme={theme} goneThemeId="t1" onClose={jest.fn()} onCreate={async () => true} />,
    );
    await settle();
    view.unmount();

    // Check whether 'Theodicy group' survived anywhere (screen or draft)
    const rawValues = draftsInStorage().map(k => localStorage.getItem(k) ?? '').join('\n');
    expect(rawValues).toContain('Theodicy group');
  });

  it('«Skip» asks before a typed answer goes', async () => {
    const onSubmit = jest.fn(() => persistedWrite(Promise.resolve()));
    const onClose = jest.fn();
    render(<MarkAnsweredModal prayerId="p1" onClose={onClose} onSubmit={onSubmit} />);
    typeInto(screen.getByLabelText('prayer.markAnswered.placeholder'), 'Long testimony I just typed');
    await settle();

    // Clicking "Skip" (mark answered without answer text) while words are typed!
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'prayer.markAnswered.skip' })); });
    await settle();

    // Either it asked before dropping, OR the draft was NOT deleted as "saved"!
    const askedOrKept = !onClose.mock.calls.length || draftsInStorage().length > 0;
    expect(askedOrKept).toBe(true);
  });
});
