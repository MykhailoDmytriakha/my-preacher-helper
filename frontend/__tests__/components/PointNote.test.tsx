import { ScriptureLinks } from '@/components/bible/ScriptureLinks';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

import PointNote from '@/components/PointNote';
import { useModalLayer } from '@/hooks/useModalLayer';

const labels = {
  label: 'Reminder',
  placeholder: 'What to say here',
  clear: 'Delete reminder',
  add: 'Add reminder',
  deleteConfirm: { key: 'Delete this reminder?' },
};

describe('PointNote editing', () => {
  const longNote = 'First paragraph\nSecond paragraph\nThird paragraph\nFourth paragraph';
  let scrollHeight: PropertyDescriptor | undefined;
  let style: HTMLStyleElement;

  beforeEach(() => {
    // JSDOM has no layout; give the real autosizer deterministic line measurements.
    scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get() { return this instanceof HTMLTextAreaElement ? this.value.split('\n').length * 20 + 8 : 0; },
    });
    style = document.createElement('style');
    style.textContent = 'textarea { box-sizing: border-box; width: 300px; padding: 4px; border: 1px solid; font-size: 14px; line-height: 20px; }';
    document.head.appendChild(style);
  });

  afterEach(() => {
    style.remove();
    if (scrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scrollHeight);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
  });

  it('fits existing multiline text and grows and shrinks while editing without saving', () => {
    const onChange = jest.fn();
    render(<PointNote labels={labels} note={longNote} onChange={onChange} />);
    fireEvent.click(screen.getByText(/First paragraph/));
    const editor = screen.getByRole('textbox');
    expect(editor).toHaveValue(longNote);
    expect(editor.style.height).toBe('90px');
    expect(editor).toHaveClass('overflow-hidden');
    fireEvent.change(editor, { target: { value: `${longNote}\nFifth paragraph` } });
    expect(editor.style.height).toBe('110px');
    fireEvent.change(editor, { target: { value: 'Short note' } });
    expect(editor.style.height).toBe('50px');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(editor);
    expect(onChange).toHaveBeenCalledWith('Short note');
  });

  it.each([
    { action: 'Enter', opening: 'Original note' },
    { action: 'blur', opening: 'Original note' },
    { action: 'Enter', opening: undefined },
    { action: 'blur', opening: undefined },
  ])('leaves the newer note alone on $action from an untouched opening ($opening)', ({ action, opening }) => {
    const onChange = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note={opening} onChange={onChange} />);
    fireEvent.click(opening ? screen.getByText(opening) : screen.getByRole('button', { name: labels.label }));
    expect(screen.getByRole('textbox')).toHaveValue(opening ?? '');
    rerender(<PointNote labels={labels} note="Newer saved note" onChange={onChange} />);
    const field = screen.getByRole('textbox');
    if (action === 'Enter') fireEvent.keyDown(field, { key: 'Enter' });
    else fireEvent.blur(field);
    expect(screen.getByText('Newer saved note')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('saves words the user actually entered even if the underlying note updates', () => {
    const onChange = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note="Original note" onChange={onChange} />);
    fireEvent.click(screen.getByText('Original note'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Words typed here' } });
    rerender(<PointNote labels={labels} note="Newer saved note" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Words typed here');
  });

  it('keeps typed words open after a local capture is rejected and retries without submitting twice', async () => {
    let reject!: (error: Error) => void;
    const save = jest.fn().mockImplementationOnce(() => new Promise<void>((_resolve, fail) => { reject = fail; }))
      .mockResolvedValueOnce(undefined);
    const onEditingChange = jest.fn();
    render(<PointNote labels={labels} note="Opening note" onChange={jest.fn()} captureSave={() => save} onEditingChange={onEditingChange} />);
    fireEvent.click(screen.getByText('Opening note'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Kept private words' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    expect(save).toHaveBeenCalledTimes(1);
    expect(onEditingChange.mock.calls).toEqual([[false], [true]]);
    await act(async () => { reject(new Error('Local storage refused the capture')); });
    expect(field).toHaveValue('Kept private words');
    expect(field).not.toHaveAttribute('readonly');
    expect(onEditingChange).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(field).not.toBeInTheDocument());
    expect(onEditingChange).toHaveBeenLastCalledWith(false);
    expect(save.mock.calls).toEqual([['Kept private words'], ['Kept private words']]);
  });

  // The owner, 2026-12-05: the × of a note under a point shows only while the note is pointed at (with a mouse;
  // on touch always) — the shared rule of `HoverActions.module.css`, whose classes Jest names as they are.
  it('puts its × under the hover rule: the note is the item, the × its action', () => {
    render(<PointNote labels={labels} note="Remember the road" onChange={jest.fn()} />);
    const clear = screen.getByRole('button', { name: labels.clear });
    expect(clear).toHaveClass('actions');
    expect(clear.parentElement).toHaveClass('row');
  });

  it('asks before clearing a note when the user removes its text', async () => {
    const onChange = jest.fn();
    const save = jest.fn().mockResolvedValue(undefined);
    render(<PointNote labels={labels} note="Original note" onChange={onChange} captureSave={() => save} />);
    fireEvent.click(screen.getByText('Original note'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    expect(save).not.toHaveBeenCalled();
    const question = await screen.findByRole('dialog', { name: labels.deleteConfirm.key });
    expect(within(question).getByText('Original note')).toBeInTheDocument();
    fireEvent.click(within(question).getByText('common.delete'));
    await waitFor(() => expect(field).not.toBeInTheDocument());
    expect(save.mock.calls).toEqual([[undefined]]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps replacement words that arrive before deletion (question open: %s)', async questionOpen => {
    const save = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note="Original note" onChange={save} />);
    fireEvent.click(screen.getByText('Original note'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '' } });
    if (questionOpen) {
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    }
    rerender(<PointNote labels={labels} note="Newer words" onChange={save} />);
    if (!questionOpen) fireEvent.keyDown(field, { key: 'Enter' });

    await waitFor(() => expect(screen.getByText('Newer words')).toBeVisible());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it('restores the saved words in the editor when Escape declines a keyboard-initiated deletion', async () => {
    const onChange = jest.fn();
    render(<PointNote labels={labels} note="Keep these words" onChange={onChange} />);
    fireEvent.click(screen.getByText('Keep these words'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const question = await screen.findByRole('dialog');
    fireEvent.keyDown(within(question).getByText('common.cancel'), { key: 'Escape' });

    await waitFor(() => expect(field).toHaveValue('Keep these words'));
    expect(field).not.toHaveAttribute('readonly');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('cancels an expanded draft with Escape without persisting it', () => {
    const onChange = jest.fn();
    render(<PointNote labels={labels} note="Original note" onChange={onChange} />);
    fireEvent.click(screen.getByText('Original note'));
    const editor = screen.getByRole('textbox');
    fireEvent.change(editor, { target: { value: longNote } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText('Original note')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('cancels the note on Escape and leaves the window it sits in open', () => {
    const onClose = jest.fn();
    function InWindow() {
      const layer = useModalLayer({ onClose });
      return <div {...layer}><PointNote labels={labels} note="Original note" onChange={jest.fn()} /></div>;
    }
    render(<InWindow />);
    fireEvent.click(screen.getByText('Original note'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps Shift+Enter for a newline and Enter for saving', () => {
    const onChange = jest.fn();
    render(<PointNote labels={labels} note="Original note" onChange={onChange} />);
    fireEvent.click(screen.getByText('Original note'));
    const editor = screen.getByRole('textbox');
    expect(fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(editor, { target: { value: longNote } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(longNote);
  });

  it('closes the question on Escape pressed inside it and returns focus to the ×', async () => {
    const onChange = jest.fn();
    render(<PointNote labels={labels} note="Keep me" onChange={onChange} />);
    const clear = screen.getByLabelText(labels.clear);
    clear.focus();
    fireEvent.click(clear);
    const question = await screen.findByRole('dialog');
    // The key goes where a real key goes: to the focused control inside the question.
    fireEvent.keyDown(within(question).getByText('common.cancel'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText(labels.clear)).toHaveFocus());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not delete a note that became read-only while the question was open', async () => {
    const onChange = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note="Locked meanwhile" onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(labels.clear));
    const question = await screen.findByRole('dialog');
    rerender(<PointNote labels={labels} note="Locked meanwhile" onChange={onChange} isReadOnly />);
    fireEvent.click(within(question).getByText('common.delete'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('asks before the × clears the note, and keeps it when the question is cancelled', async () => {
    const onChange = jest.fn();
    const hostClick = jest.fn();
    render(
      <div onClick={hostClick}>
        <PointNote labels={labels} note="What I want to say here" onChange={onChange} />
      </div>
    );

    fireEvent.click(screen.getByLabelText(labels.clear));
    const question = await screen.findByRole('dialog');
    expect(within(question).getByText(labels.deleteConfirm.key)).toBeInTheDocument();
    expect(within(question).getByText('What I want to say here')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(within(question).getByText('common.cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('What I want to say here')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(labels.clear));
    fireEvent.click(within(await screen.findByRole('dialog')).getByText('common.delete'));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(undefined));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Answering the question must not fall through to the note or its host.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(hostClick).not.toHaveBeenCalled();
  });

  it('asks in the host\'s own words when the host renames the note', async () => {
    render(<PointNote note="Scratch idea" onChange={jest.fn()} labels={{ ...labels, clear: 'Delete scratch', deleteConfirm: { key: 'Delete this scratch?' } }} />);
    fireEvent.click(screen.getByLabelText('Delete scratch'));
    expect(await screen.findByRole('dialog', { name: 'Delete this scratch?' })).toBeInTheDocument();
  });

  it('withdraws the question when the note text changes while asking, and never clears the new text', async () => {
    const onChange = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note="Old text" onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(labels.clear));
    await screen.findByRole('dialog');
    rerender(<PointNote labels={labels} note="New text" onChange={onChange} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('New text')).toBeInTheDocument();
  });

  it('does not bring back a question once the note it was about is gone', async () => {
    const onChange = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note="First" onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(labels.clear));
    await screen.findByRole('dialog');
    rerender(<PointNote labels={labels} note={undefined} onChange={onChange} />);
    rerender(<PointNote labels={labels} note="Written again" onChange={onChange} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps tracking the newest question when × is pressed again while one is open', async () => {
    const onChange = jest.fn();
    const { rerender } = render(<PointNote labels={labels} note="Old text" onChange={onChange} />);
    const clear = screen.getByLabelText(labels.clear);
    fireEvent.click(clear);
    await screen.findByRole('dialog');
    fireEvent.click(clear); // e.g. reached again with Shift+Tab and Enter behind the window
    await act(async () => {}); // let the replaced question's continuation run
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    rerender(<PointNote labels={labels} note="New text" onChange={onChange} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onChange).not.toHaveBeenCalled();
  });
});

it.each([false, true])('opens a verse from a displayed reminder without editing it (read-only=%s)', (isReadOnly) => {
  const onOpen = jest.fn();
  const onChange = jest.fn();
  render(<ScriptureLinks onOpen={onOpen}><PointNote labels={labels} note="Read Ruth 1:2" onChange={onChange} isReadOnly={isReadOnly} /></ScriptureLinks>);
  fireEvent.click(screen.getByRole('button', { name: 'Ruth 1:2' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ book: 'Ruth', chapter: 1, fromVerse: 2 }));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(onChange).not.toHaveBeenCalled();
  if (!isReadOnly) {
    fireEvent.click(screen.getByText('Read', { exact: true }));
    expect(screen.getByRole('textbox')).toHaveValue('Read Ruth 1:2');
  }
});
