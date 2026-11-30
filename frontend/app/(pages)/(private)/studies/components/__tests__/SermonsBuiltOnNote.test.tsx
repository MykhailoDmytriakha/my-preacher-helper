import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { useSermonsBuiltOnNote } from '@/hooks/useSermonNoteLinks';

import SermonsBuiltOnNote, { SermonsBuiltOnNoteMenu, useCreateSermonFromNote } from '../SermonsBuiltOnNote';

import type { Sermon } from '@/models/models';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // A count is echoed, so the capsule's «Проповеди · 3» is visible as `…openList:3`.
    t: (key: string, options?: { count?: number }) => (options?.count === undefined ? key : `${key}:${options.count}`),
    i18n: { language: 'ru' },
  }),
}));

jest.mock('@/hooks/useSermonNoteLinks', () => ({
  useSermonsBuiltOnNote: jest.fn(),
}));

// The dialog has its own suite; here it only has to receive what the note knows about itself, and whom to give the
// focus back to.
jest.mock('../CreateSermonFromNoteModal', () => ({
  __esModule: true,
  default: (props: { noteId: string; noteTitle: string; noteContent: string; scriptureRefs: unknown[]; onClose: () => void; returnFocusTo?: { current: HTMLElement | null } }) => (
    <div data-testid="create-modal-stub">
      <span data-testid="stub-props">{`${props.noteId}|${props.noteTitle}|${props.noteContent}|${props.scriptureRefs.length}`}</span>
      <span data-testid="stub-return">{props.returnFocusTo?.current?.getAttribute('data-testid') ?? ''}</span>
      <button type="button" onClick={props.onClose}>
        close
      </button>
    </div>
  ),
}));

const mockUseSermonsBuiltOnNote = useSermonsBuiltOnNote as jest.MockedFunction<typeof useSermonsBuiltOnNote>;

const aSermon = (id: string, title: string, verse = ''): Sermon =>
  ({ id, title, verse, date: '2026-08-10T00:00:00.000Z', thoughts: [], userId: 'u1' }) as Sermon;

describe('SermonsBuiltOnNote — the door from a note to a sermon', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: false });
  });

  it('renders nothing for an unsaved note: there is nothing on the server to cut', () => {
    const { container } = render(<SermonsBuiltOnNote noteId={undefined} onCreate={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  // The owner, 2026-11-30, board «Проповеди из заметки — наверх», variant C: at the top of the panel an empty section
  // must not call out — one quiet grey line and its «+», no sentence under it.
  it('is one quiet grey line with its «+» while no sermon is built on the note', () => {
    render(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);
    expect(screen.getByText('studiesWorkspace.builtSermons.title')).toBeInTheDocument();
    expect(screen.getByTestId('sermons-built-on-note')).toHaveAttribute('data-quiet', 'true');
    expect(screen.getByTestId('built-sermons-heading')).toHaveClass('text-gray-500');
    expect(screen.getByTestId('built-sermons-heading')).not.toHaveClass('text-blue-600');
    expect(screen.queryByTestId('built-sermons-empty')).toBeNull();
    // The «+» is all the section has, so it waits for no hover.
    expect(screen.getByTestId('create-sermon-from-note')).toHaveAccessibleName('studiesWorkspace.builtSermons.create');
    expect(screen.getByTestId('create-sermon-from-note-slot')).not.toHaveClass('actions');
  });

  it('puts its door in the heading, revealed with a mouse while the pointer is over the section', () => {
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [aSermon('s1', 'One')], loading: false });
    render(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);
    const section = screen.getByTestId('sermons-built-on-note');
    const slot = screen.getByTestId('create-sermon-from-note-slot');
    // HoverActions.module.css: `row` on the host, `actions` on the buttons (an identity proxy in Jest).
    expect(section).toHaveClass('row');
    expect(slot).toHaveClass('actions');
    // In the heading line, not under the list as the old full-width button was.
    expect(slot.parentElement).toContainElement(screen.getByTestId('built-sermons-heading'));
    expect(section.lastElementChild).not.toContainElement(slot);
    expect(section).not.toHaveAttribute('data-quiet');
    expect(screen.getByTestId('built-sermons-heading')).toHaveClass('text-blue-600');
  });

  it('keeps known linked sermons without treating the first page as a total', () => {
    const first = aSermon('s1', 'First linked sermon');
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [first], loading: false, complete: false, checking: true });
    const { rerender } = render(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);
    expect(screen.getByText('First linked sermon')).toBeInTheDocument();
    expect(screen.getByTestId('create-sermon-from-note')).toBeEnabled();
    expect(screen.queryByTestId('built-sermons-count')).toBeNull();

    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [first, aSermon('s2', 'Second linked sermon')], loading: false, complete: true });
    rerender(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);
    expect(screen.getByTestId('built-sermons-count')).toHaveTextContent('2');
  });

  it('lists the sermons, hides the empty line, and keeps the door', () => {
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [aSermon('s1', 'One'), aSermon('s2', 'Two')], loading: false });
    render(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);
    expect(screen.getByText('studiesWorkspace.builtSermons.title')).toBeInTheDocument();
    expect(screen.getAllByTestId('built-sermon-link')).toHaveLength(2);
    expect(screen.queryByTestId('built-sermons-empty')).toBeNull();
    expect(screen.getByTestId('create-sermon-from-note')).toBeInTheDocument();
  });

  it('gives the name the whole row, so two sermons from one note are told apart', () => {
    // The names of sermons grown out of one note open with the same words. On one line beside
    // a date the column left 142px for the name and cut it at seventeen characters, which drew
    // two DIFFERENT sermons as two identical rows.
    mockUseSermonsBuiltOnNote.mockReturnValue({
      sermons: [
        aSermon('s1', 'Молитва Иависа: не своё умение, а рука Господня', '1 Пар 4:10'),
        aSermon('s2', 'Молитва Иависа: рука Господня над делом рук наших', '1 Пар 4:9-10'),
      ],
      loading: false,
    });
    render(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);

    const titles = screen.getAllByTestId('built-sermon-title');
    expect(titles.map((node) => node.textContent)).toEqual([
      'Молитва Иависа: не своё умение, а рука Господня',
      'Молитва Иависа: рука Господня над делом рук наших',
    ]);
    // Two lines, not one truncated one: the class is what buys the second line back.
    expect(titles[0]).toHaveClass('line-clamp-2');

    // The passage leads the second line — it is what actually differs between the two.
    const metas = screen.getAllByTestId('built-sermon-meta');
    expect(metas[0]).toHaveTextContent('1 Пар 4:10 · 10.08.2026');
    expect(metas[1]).toHaveTextContent('1 Пар 4:9-10 · 10.08.2026');

    expect(screen.getByTestId('built-sermons-count')).toHaveTextContent('2');
  });

  it('shows the date alone when a sermon has no verse yet: no orphaned separator', () => {
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [aSermon('s1', 'Без стиха')], loading: false });
    render(<SermonsBuiltOnNote noteId="n1" onCreate={jest.fn()} />);
    expect(screen.getByTestId('built-sermon-meta')).toHaveTextContent('10.08.2026');
    expect(screen.getByTestId('built-sermon-meta').textContent).not.toContain('·');
  });

  it('holds the door shut while the note has edits the server has not confirmed, and says why', () => {
    render(<SermonsBuiltOnNote noteId="n1" noteBusy onCreate={jest.fn()} />);
    const button = screen.getByTestId('create-sermon-from-note');
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'studiesWorkspace.builtSermons.createDisabledUnsaved');
  });

  it('hands its «+» to the page as the dialog\'s opener', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn();
    render(<SermonsBuiltOnNote noteId="n1" onCreate={onCreate} />);
    await user.click(screen.getByTestId('create-sermon-from-note'));
    expect(onCreate).toHaveBeenCalledWith(screen.getByTestId('create-sermon-from-note'));
  });
});

// The dialog is the page's (Codex review, 2026-11-30): which of the section and the capsule is drawn changes with the
// width — a phone turned on its side — and a dialog inside them closed with what was typed and with a paid cut.
describe('useCreateSermonFromNote — the new-sermon dialog, held by the page', () => {
  function Page({ unsaved = false, narrow }: { unsaved?: boolean; narrow: boolean }) {
    const dialog = useCreateSermonFromNote({
      noteId: unsaved ? undefined : 'n1',
      noteTitle: 'Молитва Иависа',
      noteContent: 'Иавис воззвал к Богу.',
      scriptureRefs: [{ book: '1 Chronicles', chapter: 4, fromVerse: 9, toVerse: 10, id: 'r1' }],
    });
    return (
      <>
        {narrow
          // In another wrapper, as the header's capsule is another component than the panel's «+»: a new element.
          ? <span><button type="button" data-testid="capsule" data-sermon-opener="" onClick={(event) => dialog.open(event.currentTarget)}>capsule</button></span>
          : <button type="button" data-testid="panel-plus" data-sermon-opener="" onClick={(event) => dialog.open(event.currentTarget)}>plus</button>}
        {dialog.dialog}
      </>
    );
  }

  it('opens with what the note knows about itself and the button that opened it, and closes again', async () => {
    const user = userEvent.setup();
    render(<Page narrow={false} />);
    expect(screen.queryByTestId('create-modal-stub')).toBeNull();

    await user.click(screen.getByTestId('panel-plus'));
    expect(screen.getByTestId('stub-props')).toHaveTextContent('n1|Молитва Иависа|Иавис воззвал к Богу.|1');
    expect(screen.getByTestId('stub-return')).toHaveTextContent('panel-plus');

    await user.click(screen.getByText('close'));
    expect(screen.queryByTestId('create-modal-stub')).toBeNull();
  });

  it('stays open when the width swaps the panel for the capsule', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Page narrow={false} />);
    await user.click(screen.getByTestId('panel-plus'));

    rerender(<Page narrow />);
    expect(screen.getByTestId('create-modal-stub')).toBeInTheDocument();

    // The «+» that opened it is gone; closing gives the focus to the door drawn now (Codex review, round 2).
    await user.click(screen.getByText('close'));
    await waitFor(() => expect(screen.getByTestId('capsule')).toHaveFocus());
  });

  it('opens nothing for a note that is not saved yet', async () => {
    const user = userEvent.setup();
    render(<Page unsaved narrow={false} />);
    await user.click(screen.getByTestId('panel-plus'));
    expect(screen.queryByTestId('create-modal-stub')).toBeNull();
  });
});

// Where the page has no side panel (narrow screens), the same sermons are one capsule in the header — the look the
// analysis's header in the Bible already has: «Проповедь +» while there are none, «Проповеди · 3» with their list.
describe('SermonsBuiltOnNoteMenu — the sermons as one capsule in the header', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: false });
  });

  it('renders nothing for an unsaved note', () => {
    const { container } = render(<SermonsBuiltOnNoteMenu noteId={undefined} onCreate={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is «Проповедь +» while there are none, and opens the new-sermon dialog at once', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn();
    render(<SermonsBuiltOnNoteMenu noteId="n1" onCreate={onCreate} />);
    const capsule = screen.getByTestId('sermons-built-on-note-menu-create');
    expect(capsule).toHaveTextContent('studiesWorkspace.builtSermons.new');
    expect(capsule).toHaveAccessibleName('studiesWorkspace.builtSermons.create');
    expect(screen.queryByTestId('sermons-built-on-note-menu-trigger')).toBeNull();

    await user.click(capsule);
    expect(onCreate).toHaveBeenCalledWith(capsule);
  });

  // «Проповедь +» claims there are none (Codex review, 2026-11-30): before the read has finished, or when it failed,
  // the capsule opens the list instead, and the list says what is going on.
  it.each([
    ['still loading', { loading: true }, 'common.loading'],
    ['failed', { error: new Error('offline') }, 'dataSync.backgroundFailure'],
  ])('does not claim there are none while the read is %s', async (_name, read, said) => {
    const user = userEvent.setup();
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: false, ...read });
    render(<SermonsBuiltOnNoteMenu noteId="n1" onCreate={jest.fn()} />);

    expect(screen.queryByTestId('sermons-built-on-note-menu-create')).toBeNull();
    const trigger = screen.getByTestId('sermons-built-on-note-menu-trigger');
    expect(trigger).toHaveAccessibleName('studiesWorkspace.builtSermons.title');
    await user.click(trigger);
    expect(screen.getByText(said)).toBeInTheDocument();
    expect(screen.getByTestId('sermons-built-on-note-menu-list-create')).toBeInTheDocument();
  });

  it('on a phone is the book and «+» with no words, tall enough for a finger', () => {
    render(<SermonsBuiltOnNoteMenu noteId="n1" compact onCreate={jest.fn()} />);
    const capsule = screen.getByTestId('sermons-built-on-note-menu-create');
    expect(capsule).not.toHaveTextContent('studiesWorkspace.builtSermons.new');
    expect(capsule).toHaveAccessibleName('studiesWorkspace.builtSermons.create');
    // One height only: with h-8 beside it Tailwind's order made it 32 px on the live page.
    expect(capsule).toHaveClass('h-11');
    expect(capsule).not.toHaveClass('h-8');
  });

  it.each([
    ['one', 1],
    ['several', 3],
  ])('with %s sermon(s) says how many and opens their list with the door under it', async (_name, count) => {
    const user = userEvent.setup();
    mockUseSermonsBuiltOnNote.mockReturnValue({
      sermons: Array.from({ length: count }, (_, i) => aSermon(`s${i + 1}`, `Sermon ${i + 1}`, '1 Пар 4:10')),
      loading: false,
    });
    const onCreate = jest.fn();
    render(<SermonsBuiltOnNoteMenu noteId="n1" onCreate={onCreate} />);

    const trigger = screen.getByTestId('sermons-built-on-note-menu-trigger');
    expect(trigger).toHaveTextContent(`studiesWorkspace.builtSermons.openList:${count}`);
    expect(screen.queryByTestId('built-sermon-link')).toBeNull();

    await user.click(trigger);
    const links = screen.getAllByTestId('built-sermon-link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(Array.from({ length: count }, (_, i) => `/sermons/s${i + 1}`));

    await user.click(screen.getByTestId('sermons-built-on-note-menu-list-create'));
    // The capsule, which stays, is what the dialog gives the focus back to.
    expect(onCreate).toHaveBeenCalledWith(trigger);
    // The list closed behind the dialog.
    expect(screen.queryByTestId('built-sermon-link')).toBeNull();
  });

  it('keeps a long name whole in the list: two lines, not cut in the capsule', async () => {
    const user = userEvent.setup();
    const long = 'Молитва Иависа — 1 Пар 4:10: «И воззвал Иавис к Богу Израилеву, говоря: о, если бы Ты благословил меня»';
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [aSermon('s1', long)], loading: false });
    render(<SermonsBuiltOnNoteMenu noteId="n1" onCreate={jest.fn()} />);

    expect(screen.getByTestId('sermons-built-on-note-menu-trigger')).not.toHaveTextContent(long);
    await user.click(screen.getByTestId('sermons-built-on-note-menu-trigger'));
    expect(screen.getByTestId('built-sermon-title')).toHaveTextContent(long);
    expect(screen.getByTestId('built-sermon-title')).toHaveClass('line-clamp-2');
  });

  it('keeps an open compact list visible when the pending read finishes empty', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn();
    const view = () => <SermonsBuiltOnNoteMenu noteId="n1" compact onCreate={onCreate} />;
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: true });
    const { rerender } = render(view());
    const trigger = screen.getByTestId('sermons-built-on-note-menu-trigger');
    await user.click(trigger);
    expect(screen.getByText('common.loading')).toBeInTheDocument();

    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: false, complete: true });
    rerender(view());
    expect(screen.getByTestId('sermons-built-on-note-menu-trigger')).toBe(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('built-sermons-empty')).toHaveTextContent('studiesWorkspace.builtSermons.empty');
    expect(screen.queryByTestId('sermons-built-on-note-menu-create')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('sermons-built-on-note-menu-list-create'));
    expect(onCreate).toHaveBeenCalledWith(trigger);
    expect(screen.queryByTestId('built-sermons-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('sermons-built-on-note-menu-create')).toBeInTheDocument();
  });

  it.each(['Escape', 'outside control'] as const)('preserves the right keyboard target after closing via %s', async dismissal => {
    const user = userEvent.setup();
    const view = () => <>
      <SermonsBuiltOnNoteMenu noteId="n1" compact onCreate={jest.fn()} />
      <button type="button">Outside control</button>
    </>;
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: true });
    const { rerender } = render(view());
    await user.click(screen.getByTestId('sermons-built-on-note-menu-trigger'));

    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [], loading: false, complete: true });
    rerender(view());
    screen.getByTestId('sermons-built-on-note-menu-list-create').focus();
    const outside = screen.getByRole('button', { name: 'Outside control' });
    if (dismissal === 'Escape') await user.keyboard('{Escape}');
    else await user.click(outside);
    const replacement = await screen.findByTestId('sermons-built-on-note-menu-create');
    expect(dismissal === 'Escape' ? replacement : outside).toHaveFocus();
  });

  it('on a phone shows the book and the number', () => {
    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [aSermon('s1', 'A'), aSermon('s2', 'B'), aSermon('s3', 'C')], loading: false });
    render(<SermonsBuiltOnNoteMenu noteId="n1" compact align="right" onCreate={jest.fn()} />);
    const trigger = screen.getByTestId('sermons-built-on-note-menu-trigger');
    expect(trigger).toHaveTextContent(/^3$/);
    expect(trigger).toHaveAccessibleName('studiesWorkspace.builtSermons.openList:3');
    expect(trigger).toHaveClass('h-11');
    expect(trigger).not.toHaveClass('h-8');
  });

  it('holds both doors shut while the note has unconfirmed edits, and says why', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<SermonsBuiltOnNoteMenu noteId="n1" noteBusy onCreate={jest.fn()} />);
    expect(screen.getByTestId('sermons-built-on-note-menu-create')).toBeDisabled();
    expect(screen.getByTestId('sermons-built-on-note-menu-create')).toHaveAttribute('title', 'studiesWorkspace.builtSermons.createDisabledUnsaved');
    unmount();

    mockUseSermonsBuiltOnNote.mockReturnValue({ sermons: [aSermon('s1', 'One')], loading: false });
    render(<SermonsBuiltOnNoteMenu noteId="n1" noteBusy onCreate={jest.fn()} />);
    await user.click(screen.getByTestId('sermons-built-on-note-menu-trigger'));
    // The list still opens: reading what was preached does not wait for a save.
    expect(screen.getByTestId('built-sermon-link')).toBeInTheDocument();
    expect(screen.getByTestId('sermons-built-on-note-menu-list-create')).toBeDisabled();
  });
});
