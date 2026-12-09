import { act, render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import OutlineBoard from '@/components/plan-editor/OutlineBoard';
import { ScriptureLinks } from '@/components/bible/ScriptureLinks';
import { useModalLayer } from '@/hooks/useModalLayer';

import type { ScratchNote, SermonOutline } from '@/models/models';

const empty = (): SermonOutline => ({ introduction: [], main: [], conclusion: [] });

afterEach(cleanup);

describe('OutlineBoard', () => {
  it('opens point and sub-point references without changing the outline or entering edit mode', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [{
        id: 'p-ruth',
        text: 'Read Ruth 1:2',
        subPoints: [{ id: 'sp-ruth', text: 'Read Ruth 2:1', position: 1000 }],
      }],
      conclusion: [],
    };
    const onChange = jest.fn();
    const onOpen = jest.fn();
    render(
      <ScriptureLinks onOpen={onOpen}>
        <OutlineBoard value={value} onChange={onChange} />
      </ScriptureLinks>
    );

    const pointReference = screen.getByRole('button', { name: 'Ruth 1:2' });
    const subPointReference = screen.getByRole('button', { name: 'Ruth 2:1' });
    fireEvent.click(pointReference);
    fireEvent.click(subPointReference);

    expect(onOpen).toHaveBeenNthCalledWith(1, expect.objectContaining({ book: 'Ruth', chapter: 1, fromVerse: 2 }));
    expect(onOpen).toHaveBeenNthCalledWith(2, expect.objectContaining({ book: 'Ruth', chapter: 2, fromVerse: 1 }));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.doubleClick(pointReference);
    fireEvent.doubleClick(subPointReference);
    expect(screen.queryByPlaceholderText('structure.editPointPlaceholder')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('structure.subPointPlaceholder')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders three section columns', () => {
    render(<OutlineBoard value={empty()} onChange={jest.fn()} />);
    expect(screen.getByTestId('outline-board-column-introduction')).toBeInTheDocument();
    expect(screen.getByTestId('outline-board-column-main')).toBeInTheDocument();
    expect(screen.getByTestId('outline-board-column-conclusion')).toBeInTheDocument();
    expect(screen.queryByTestId('scratch-note-pool-band')).not.toBeInTheDocument();
  });

  it('adds a point to a section and emits the new outline (with a fresh id)', () => {
    const onChange = jest.fn();
    render(<OutlineBoard value={empty()} onChange={onChange} />);

    const introCol = screen.getByTestId('outline-board-column-introduction');
    fireEvent.click(within(introCol).getByText('structure.addPointButton'));
    const input = within(introCol).getByPlaceholderText('structure.addPointPlaceholder');
    fireEvent.change(input, { target: { value: 'context of the parable' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as SermonOutline;
    expect(next.introduction).toHaveLength(1);
    expect(next.introduction[0].text.toLowerCase()).toContain('context of the parable');
    expect(next.introduction[0].id).toBeTruthy();
    expect(next.main).toHaveLength(0);
    expect(next.conclusion).toHaveLength(0);
  });

  it.each(['introduction', 'main', 'conclusion'] as const)(
    'cancels an uncommitted point in %s and restores the add control',
    (section) => {
      const onChange = jest.fn();
      render(<OutlineBoard value={empty()} onChange={onChange} />);
      const column = screen.getByTestId(`outline-board-column-${section}`);
      fireEvent.click(within(column).getByRole('button', { name: 'structure.addPointButton' }));
      fireEvent.change(within(column).getByPlaceholderText('structure.addPointPlaceholder'), {
        target: { value: 'Uncommitted point' },
      });
      fireEvent.click(within(column).getByRole('button', { name: 'common.cancel' }));

      expect(onChange).not.toHaveBeenCalled();
      expect(within(column).queryByPlaceholderText('structure.addPointPlaceholder')).not.toBeInTheDocument();
      fireEvent.click(within(column).getByRole('button', { name: 'structure.addPointButton' }));
      expect(within(column).getByPlaceholderText('structure.addPointPlaceholder')).toHaveValue('');
      expect(onChange).not.toHaveBeenCalled();
    }
  );

  it('edits an existing point text', () => {
    const value: SermonOutline = {
      introduction: [{ id: 'p1', text: 'Old text' }],
      main: [],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);

    const introCol = screen.getByTestId('outline-board-column-introduction');
    fireEvent.click(within(introCol).getByLabelText('common.edit'));
    const input = within(introCol).getByDisplayValue('Old text');
    fireEvent.change(input, { target: { value: 'New text' } });
    fireEvent.click(within(introCol).getByLabelText('common.save'));

    const next = onChange.mock.calls.at(-1)![0] as SermonOutline;
    expect(next.introduction[0].id).toBe('p1');
    expect(next.introduction[0].text.toLowerCase()).toContain('new text');
  });

  it('deletes a point after confirming in the overlay', () => {
    const value: SermonOutline = {
      introduction: [{ id: 'p1', text: 'To delete' }],
      main: [],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);

    const introCol = screen.getByTestId('outline-board-column-introduction');
    fireEvent.click(within(introCol).getByLabelText('common.delete')); // opens the confirm overlay
    // nothing removed until confirmed
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('common.delete')); // the overlay's confirm button (text, not aria)
    const next = onChange.mock.calls.at(-1)![0] as SermonOutline;
    expect(next.introduction).toHaveLength(0);
  });

  it('keeps the point when the delete overlay is cancelled', () => {
    const value: SermonOutline = {
      introduction: [{ id: 'p1', text: 'Keep me' }],
      main: [],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);
    const introCol = screen.getByTestId('outline-board-column-introduction');
    fireEvent.click(within(introCol).getByLabelText('common.delete'));
    fireEvent.click(screen.getByText('common.cancel'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not render add controls when read-only', () => {
    render(<OutlineBoard value={empty()} onChange={jest.fn()} isReadOnly />);
    expect(screen.queryByText('structure.addPointButton')).not.toBeInTheDocument();
  });

  it('appends a normalized sub-point after the highest existing position', () => {
    const existing = { id: 's1', text: 'Existing', position: 4000 };
    const value: SermonOutline = {
      introduction: [],
      main: [{ id: 'p1', text: 'Point', subPoints: [existing] }],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);
    fireEvent.click(screen.getByText('structure.addSubPoint'));
    const input = screen.getByPlaceholderText('structure.subPointPlaceholder');
    fireEvent.change(input, { target: { value: '  new supporting idea  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].main[0].subPoints).toEqual([
      existing,
      { id: expect.any(String), text: 'New supporting idea', position: 5000 },
    ]);
    expect(value.main[0].subPoints).toEqual([existing]);
    expect(screen.queryByPlaceholderText('structure.subPointPlaceholder')).not.toBeInTheDocument();
  });

  it.each(['point', 'sub-point'])('keeps a refreshed %s title when confirming its untouched input', target => {
    const point = { id: 'p1', text: 'Opening point', subPoints: [{ id: 's1', text: 'Opening sub-point', position: 1000 }] };
    const opening = target === 'point' ? point.text : point.subPoints[0].text;
    const nextPoint = target === 'point'
      ? { ...point, text: 'Saved on the phone' }
      : { ...point, subPoints: [{ ...point.subPoints[0], text: 'Saved on the phone' }] };
    const onChange = jest.fn();
    const { rerender } = render(<OutlineBoard value={{ ...empty(), main: [point] }} onChange={onChange} />);
    fireEvent.doubleClick(screen.getByText(opening));
    rerender(<OutlineBoard value={{ ...empty(), main: [nextPoint] }} onChange={onChange} />);
    fireEvent.keyDown(screen.getByDisplayValue(opening), { key: 'Enter' });

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Saved on the phone')).toBeVisible();
  });

  it('edits a sub-point while preserving its identity, position and siblings', () => {
    const first = { id: 's1', text: 'First', position: 1000, note: 'Keep this note' };
    const second = { id: 's2', text: 'Second', position: 2000 };
    const value: SermonOutline = {
      introduction: [],
      main: [{ id: 'p1', text: 'Point', subPoints: [first, second] }],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);
    fireEvent.doubleClick(screen.getByText('First'));
    fireEvent.change(screen.getByDisplayValue('First'), { target: { value: '  revised first  ' } });
    fireEvent.click(screen.getByLabelText('common.save'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].main[0].subPoints).toEqual([
      { ...first, text: 'Revised first' },
      second,
    ]);
    expect(value.main[0].subPoints).toEqual([first, second]);
  });

  it('confirms sub-point deletion before emitting an updated outline', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [{ id: 'p1', text: 'Point', subPoints: [{ id: 's1', text: 'Child', position: 1000 }] }],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);
    const childRow = screen.getByText('Child').parentElement!;
    fireEvent.click(within(childRow).getByLabelText('common.delete'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('structure.subPointDeleteTextConfirm')).toBeInTheDocument();
    fireEvent.click(screen.getByText('common.delete'));
    expect(onChange.mock.calls[0][0].main[0].subPoints).toEqual([]);
  });

  it('asks before deleting a sub-point that carries text even when no thoughts are attached', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [{ id: 'p1', text: 'Point', subPoints: [{ id: 's1', text: 'My words here', position: 1000 }] }],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);
    const childRow = screen.getByText('My words here').parentElement!;
    fireEvent.click(within(childRow).getByLabelText('common.delete'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('structure.subPointDeleteTextConfirm')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('common.cancel'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('My words here')).toBeInTheDocument();

    fireEvent.click(within(childRow).getByLabelText('common.delete'));
    fireEvent.click(screen.getByText('common.delete'));
    expect(onChange.mock.calls[0][0].main[0].subPoints).toEqual([]);
  });

  it('never submits a surrounding form from its own buttons', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [{ id: 'p1', text: 'Point', subPoints: [{ id: 's1', text: 'My words here', position: 1000 }] }],
      conclusion: [],
    };
    const onSubmit = jest.fn((event: React.FormEvent) => event.preventDefault());
    const { container } = render(
      <form onSubmit={onSubmit}>
        <OutlineBoard value={value} onChange={jest.fn()} />
      </form>
    );
    fireEvent.doubleClick(screen.getByText('Point'));
    fireEvent.click(screen.getByLabelText('common.save'));
    const childRow = screen.getByText('My words here').parentElement!;
    fireEvent.click(within(childRow).getByLabelText('common.delete'));
    fireEvent.click(screen.getByLabelText('common.cancel'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.querySelectorAll('button:not([type="button"])')).toHaveLength(0);
  });

  it('removes an empty sub-point at once — there is nothing written to lose', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [{ id: 'p1', text: 'Point', subPoints: [{ id: 's1', text: '', position: 1000 }] }],
      conclusion: [],
    };
    const onChange = jest.fn();
    render(<OutlineBoard value={value} onChange={onChange} />);
    const mainCol = screen.getByTestId('outline-board-column-main');
    fireEvent.click(within(mainCol).getAllByLabelText('common.delete').at(-1)!);
    expect(onChange.mock.calls[0][0].main[0].subPoints).toEqual([]);
  });

  it('renders the optional scratch pool and point/sub-point strips only when scratch is provided', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [
        {
          id: 'p1',
          text: 'Point',
          subPoints: [{ id: 's1', text: 'Sub', position: 1000 }],
        },
      ],
      conclusion: [],
    };

    const scratchNotes: ScratchNote[] = [
      { id: 'n1', text: 'Pool note', createdAt: '2026-07-05T00:00:00.000Z' },
      { id: 'n2', text: 'Point note', createdAt: '2026-07-05T00:01:00.000Z' },
      { id: 'n3', text: 'Sub note', createdAt: '2026-07-05T00:02:00.000Z' },
    ];
    const scratchProps = {
      notesById: new Map(scratchNotes.map((note) => [note.id, note])),
      onPlace: jest.fn(),
      renderNote: (note: ScratchNote) => <div>{note.text}</div>,
      poolHeader: <div>Scratch pool header</div>,
      poolEmptyLabel: 'Pool empty',
    };

    const { rerender } = render(
      <OutlineBoard
        value={value}
        onChange={jest.fn()}
        scratch={{
          ...scratchProps,
          pool: scratchNotes,
          placements: {},
        }}
      />
    );

    rerender(
      <OutlineBoard
        value={value}
        onChange={jest.fn()}
        scratch={{
          ...scratchProps,
          pool: [scratchNotes[0]],
          placements: {
            n2: { pointId: 'p1' },
            n3: { pointId: 'p1', subPointId: 's1' },
          },
        }}
      />
    );

    expect(screen.getByTestId('scratch-note-pool-band')).toHaveTextContent('Scratch pool header');
    expect(screen.getByTestId('scratch-note-pool-band')).toHaveTextContent('Pool note');
    expect(screen.getByTestId('scratch-note-pool-band')).not.toHaveTextContent('Point note');
    expect(screen.getByTestId('scratch-point-drop-zone-p1')).toHaveTextContent('Point note');
    expect(screen.getByTestId('scratch-subpoint-drop-zone-s1')).toHaveTextContent('Sub note');
    expect(screen.getByTestId('outline-board-column-main')).toHaveTextContent('structure.addSubPoint');
  });

  it('renders placed scratch notes from notesById on a fresh mount when the pool excludes them', () => {
    const value: SermonOutline = {
      introduction: [],
      main: [
        {
          id: 'p1',
          text: 'Point',
          subPoints: [{ id: 's1', text: 'Sub', position: 1000 }],
        },
      ],
      conclusion: [],
    };
    const scratchNotes: ScratchNote[] = [
      { id: 'n1', text: 'Pool note', createdAt: '2026-07-05T00:00:00.000Z' },
      { id: 'n2', text: 'Point note survives remount', createdAt: '2026-07-05T00:01:00.000Z' },
      { id: 'n3', text: 'Sub note survives remount', createdAt: '2026-07-05T00:02:00.000Z' },
    ];

    render(
      <OutlineBoard
        value={value}
        onChange={jest.fn()}
        scratch={{
          pool: [scratchNotes[0]],
          notesById: new Map(scratchNotes.map((note) => [note.id, note])),
          placements: {
            n2: { pointId: 'p1' },
            n3: { pointId: 'p1', subPointId: 's1' },
          },
          onPlace: jest.fn(),
          renderNote: (note: ScratchNote) => <div>{note.text}</div>,
          poolHeader: <div>Scratch pool header</div>,
          poolEmptyLabel: 'Pool empty',
        }}
      />
    );

    expect(screen.getByTestId('scratch-note-pool-band')).toHaveTextContent('Pool note');
    expect(screen.getByTestId('scratch-note-pool-band')).not.toHaveTextContent('Point note survives remount');
    expect(screen.getByTestId('scratch-point-drop-zone-p1')).toHaveTextContent('Point note survives remount');
    expect(screen.getByTestId('scratch-subpoint-drop-zone-s1')).toHaveTextContent('Sub note survives remount');
  });

  it('keeps reminders out of the template board', () => {
    const value: SermonOutline = {
      introduction: [{ id: 'p1', text: 'Point', note: 'remember the story' }],
      main: [],
      conclusion: [],
    };
    render(<OutlineBoard value={value} onChange={jest.fn()} />);
    expect(screen.queryByText('remember the story')).not.toBeInTheDocument();
    expect(screen.queryByText('scratch.node.add')).not.toBeInTheDocument();
  });

  // The owner, 2026-12-05: a point's sub-points hid while its title was renamed.
  it('keeps a point\'s sub-points in sight while its title is renamed', () => {
    const value: SermonOutline = {
      introduction: [{ id: 'p1', text: 'Point', note: 'remember the story', subPoints: [{ id: 's1', text: 'Sub', position: 1000 }] }],
      main: [],
      conclusion: [],
    };
    render(<OutlineBoard value={value} onChange={jest.fn()} />);
    const introCol = screen.getByTestId('outline-board-column-introduction');
    fireEvent.click(within(introCol).getAllByLabelText('common.edit')[0]);
    expect(within(introCol).getByDisplayValue('Point')).toBeInTheDocument();
    expect(screen.getByText('Sub')).toBeInTheDocument();
  });
});

describe('Escape in a field of the board closes that field, not the window around the board', () => {
  function InWindow({ value, onClose }: { value: SermonOutline; onClose: () => void }) {
    const layer = useModalLayer({ onClose });
    return <div {...layer}><OutlineBoard value={value} onChange={jest.fn()} /></div>;
  }
  const withPoint: SermonOutline = { introduction: [{ id: 'p1', text: 'Old text', subPoints: [{ id: 's1', text: 'Sub text', position: 1000 }] }], main: [], conclusion: [] };
  const open: Record<string, () => HTMLElement> = {
    'adding a point': () => {
      fireEvent.click(within(screen.getByTestId('outline-board-column-introduction')).getByText('structure.addPointButton'));
      return screen.getByPlaceholderText('structure.addPointPlaceholder');
    },
    'editing a point': () => {
      fireEvent.click(within(screen.getByTestId('outline-board-column-introduction')).getAllByLabelText('common.edit')[0]);
      return screen.getByDisplayValue('Old text');
    },
    'adding a sub-point': () => {
      fireEvent.click(screen.getByText('structure.addSubPoint'));
      return screen.getByPlaceholderText('structure.subPointPlaceholder');
    },
    'editing a sub-point': () => {
      fireEvent.doubleClick(screen.getByText('Sub text'));
      return screen.getByDisplayValue('Sub text');
    },
  };
  it('cancelling a keyboard lift of a scratch note', async () => {
    const note: ScratchNote = { id: 'n1', text: 'Loose note', createdAt: '2026-07-05T00:00:00.000Z' };
    const onClose = jest.fn();
    function ScratchInWindow() {
      const layer = useModalLayer({ onClose });
      return <div {...layer}><OutlineBoard value={empty()} onChange={jest.fn()} scratch={{
        notesById: new Map([[note.id, note]]), onPlace: jest.fn(),
        renderNote: (n: ScratchNote, handleProps) => <div><span {...handleProps}>move</span>{n.text}</div>,
        poolHeader: <div>pool</div>, poolEmptyLabel: 'empty', pool: [note], placements: {},
      }} /></div>;
    }
    render(<ScratchInWindow />);
    const handle = document.querySelector<HTMLElement>('[aria-roledescription="draggable"]')!;
    handle.focus();

    fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
    await waitFor(() => expect(handle).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.keyDown(handle, { key: 'Escape', code: 'Escape' });

    await waitFor(() => expect(handle).not.toHaveAttribute('aria-pressed', 'true'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(Object.keys(open))('%s', (flow) => {
    const onClose = jest.fn();
    render(<InWindow value={flow === 'adding a point' ? empty() : withPoint} onClose={onClose} />);
    const field = open[flow]();

    fireEvent.keyDown(field, { key: 'Escape' });

    expect(field).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a scratch note moved with the keyboard', () => {
  it('lands in the point the arrows brought it over when Space is pressed again', async () => {
    // Geometry is set by hand (jsdom lays nothing out); the sensor, the collision policy and the
    // drop handling are the real ones.
    const rect = (left: number, top = 0, width = 100, height = 60) =>
      ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) });
    const boxes = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.closest('[data-scratch-note="n"]')) return rect(0) as DOMRect;
      if (this.closest('[data-note-container="note-point:p"]')) return rect(200) as DOMRect;
      return rect(0, 0, 400, 200) as DOMRect;
    });
    const previous = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: (x: number) => {
        const target = document.querySelector(`[data-note-container="${x >= 150 ? 'note-point:p' : 'note-pool'}"]`);
        return target ? [target] : [];
      },
    });
    try {
      const note: ScratchNote = { id: 'n', text: 'Loose note', createdAt: '2026-10-03' };
      const onMove = jest.fn();
      render(<OutlineBoard value={{ introduction: [{ id: 'p', text: 'Destination' }], main: [], conclusion: [] }} onChange={jest.fn()}
        scratch={{ pool: [note], notesById: new Map([['n', note]]), placements: {}, onPlace: jest.fn(), onMove,
          renderNote: (n: ScratchNote, handleProps) => <button {...handleProps}>{n.text}</button> }} />);
      const handle = screen.getByRole('button', { name: 'Loose note' });
      handle.focus();

      fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
      await waitFor(() => expect(handle).toHaveAttribute('aria-pressed', 'true'));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
      for (let i = 0; i < 6; i++) {
        fireEvent.keyDown(handle, { key: 'ArrowRight', code: 'ArrowRight' });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      }
      await waitFor(() => expect(document.querySelector('[data-note-container="note-point:p"] [data-scratch-slot="target"]')).not.toBeNull());
      fireEvent.keyDown(handle, { key: ' ', code: 'Space' });

      await waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));
      expect(onMove).toHaveBeenCalledWith('n', { pointId: 'p' }, [], 0);
      expect(handle).not.toHaveAttribute('aria-pressed', 'true');
    } finally {
      boxes.mockRestore();
      if (previous) Object.defineProperty(document, 'elementsFromPoint', previous);
      else Reflect.deleteProperty(document, 'elementsFromPoint');
    }
  });
});

/*
 * The question before a point is deleted is a window of its own over the board (BUG-20261023-windows-let-tab-out;
 * Codex review 2026-10-27): drawn out of the editor window it stood in, it had no ring, and the editor's ring took
 * its Tab back into the board.
 */
describe('the question before a point is deleted', () => {
  function InWindow({ value }: { value: SermonOutline }) {
    const layer = useModalLayer({ onClose: jest.fn() });
    return <div {...layer}><OutlineBoard value={value} onChange={jest.fn()} /></div>;
  }
  const withPoint: SermonOutline = { introduction: [{ id: 'p1', text: 'To delete' }], main: [], conclusion: [] };

  it('keeps Tab inside itself, over the editor window it was opened from', () => {
    render(<InWindow value={withPoint} />);
    fireEvent.click(within(screen.getByTestId('outline-board-column-introduction')).getByLabelText('common.delete'));
    const question = screen.getByRole('alertdialog');
    const [cancel, remove] = within(question).getAllByRole('button');
    remove.focus();
    fireEvent.keyDown(remove, { key: 'Tab' });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(remove).toHaveFocus();
  });

  it('is cancelled by Escape, and the point stays', () => {
    const onChange = jest.fn();
    function Board() { return <OutlineBoard value={withPoint} onChange={onChange} />; }
    render(<Board />);
    fireEvent.click(within(screen.getByTestId('outline-board-column-introduction')).getByLabelText('common.delete'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});
