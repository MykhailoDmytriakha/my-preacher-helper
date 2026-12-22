import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import FormDialog, { FormActions } from '@/components/ui/FormDialog';
import { SHELL_SIDE, sideSpace } from '../../../test-utils/phoneWidth';

jest.unmock('react-dom');
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('names each dialog, describes it when provided, and closes only through explicit controls', () => {
  const close = jest.fn();
  const { rerender } = render(<FormDialog title="Create series" eyebrow="Series" description="Describe the series" onClose={close}><input aria-label="Title" /></FormDialog>);
  const dialog = screen.getByRole('dialog', { name: 'Create series' });
  expect(dialog).toHaveAccessibleDescription('Describe the series');
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  fireEvent.click(dialog.parentElement!);
  expect(close).not.toHaveBeenCalled();
  const input = screen.getByRole('textbox');
  input.focus();
  fireEvent.change(input, { target: { value: 'Unfinished draft' } });
  rerender(<FormDialog title="Create group" eyebrow="Groups" tone="emerald" onClose={close}><input aria-label="Title" /></FormDialog>);
  expect(screen.getByRole('dialog', { name: 'Create group' })).not.toHaveAttribute('aria-describedby');
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveFocus();
  expect(input).toHaveValue('Unfinished draft');
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  expect(close).toHaveBeenCalledTimes(1);
});

it('keeps cancel separate from form submission and disables only submission while saving', () => {
  const cancel = jest.fn();
  const submit = jest.fn(e => e.preventDefault());
  const contents = (saving: boolean) => <form onSubmit={submit}><FormActions onCancel={cancel} cancelLabel="Cancel" submitLabel="Save" saving={saving} tone="emerald" /></form>;
  const { rerender } = render(contents(false));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(submit).toHaveBeenCalledTimes(1);
  rerender(contents(true));
  fireEvent.click(screen.getByRole('button', { name: 'common.saving' }));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'common.saving' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
});

it('allows opt-in backdrop dismissal, protects content clicks, and blocks every close control when requested', () => {
  const close = jest.fn();
  const props = { title: 'Prayer', eyebrow: 'Journal', onClose: close, dismissOnBackdrop: true, size: 'compact' as const, tone: 'rose' as const };
  const { rerender } = render(<FormDialog {...props}><textarea aria-label="Draft" /></FormDialog>);
  const dialog = screen.getByRole('dialog', { name: 'Prayer' });
  fireEvent.click(screen.getByRole('textbox'));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(dialog.parentElement!);
  expect(close).toHaveBeenCalledTimes(1);
  close.mockClear();
  rerender(<FormDialog {...props} closeDisabled><textarea aria-label="Draft" /></FormDialog>);
  expect(screen.getByRole('button', { name: 'common.close' })).toBeDisabled();
  fireEvent.click(dialog.parentElement!);
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
  expect(close).not.toHaveBeenCalled();
});

it('supports independent validation and cancellation locks with a caller-specific saving label', () => {
  const props = { onCancel: jest.fn(), cancelLabel: 'Cancel', submitLabel: 'Add update', savingLabel: 'Saving update', tone: 'rose' as const };
  const { rerender } = render(<FormActions {...props} saving={false} submitDisabled cancelDisabled />);
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Add update' })).toBeDisabled();
  rerender(<FormActions {...props} saving />);
  expect(screen.getByRole('button', { name: 'Saving update' })).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('button', { name: 'Saving update' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
});

// Cancel discards the form's draft while the close button keeps it, so with changes made it asks first
// (BUG-20261003-one-click-delete-other-screens); with nothing changed it closes at once.
it('asks before Cancel throws away changes, and only then', async () => {
  const cancel = jest.fn();
  const props = { onCancel: cancel, cancelLabel: 'Cancel', submitLabel: 'Save', saving: false };
  const { rerender } = render(<FormActions {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'common.discardChanges.confirm' })).not.toBeInTheDocument();
  rerender(<FormActions {...props} unsaved />);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('dialog', { name: 'common.discardChanges.title' })).toHaveAccessibleDescription('common.discardChanges.description');
  fireEvent.click(screen.getByRole('button', { name: 'common.discardChanges.keep' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(cancel).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges.confirm' }));
  await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
});

it('honors backdrop opt-in for footer dialogs as well as plain dialogs', () => {
  const close = jest.fn();
  const props = { title: 'Protected form', onClose: close, footer: <button type="button">Save</button> };
  const { rerender } = render(<FormDialog {...props}><textarea aria-label="Authored text" defaultValue="Keep these words" /></FormDialog>);
  fireEvent.click(screen.getByRole('dialog', { name: 'Protected form' }).parentElement!);
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox')).toHaveValue('Keep these words');

  rerender(<FormDialog {...props} dismissOnBackdrop><textarea aria-label="Authored text" defaultValue="Keep these words" /></FormDialog>);
  fireEvent.click(screen.getByRole('dialog', { name: 'Protected form' }).parentElement!);
  expect(close).toHaveBeenCalledTimes(1);

  close.mockClear();
  rerender(<FormDialog {...props} dismissOnBackdrop closeDisabled><textarea aria-label="Authored text" defaultValue="Keep these words" /></FormDialog>);
  fireEvent.click(screen.getByRole('dialog', { name: 'Protected form' }).parentElement!);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(close).not.toHaveBeenCalled();
});

// Codex review r3: only the window with a footer stepped aside; the other stayed on screen with the page let go under it.
it('steps aside out of sight while it is away, with a footer or without', () => {
  const { rerender } = render(<FormDialog title="Away" away onClose={jest.fn()}><p>Body</p></FormDialog>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  rerender(<FormDialog title="Away" away onClose={jest.fn()} footer={<button type="button">Save</button>}><p>Body</p></FormDialog>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  rerender(<FormDialog title="Back" onClose={jest.fn()}><p>Body</p></FormDialog>);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});


describe('the visible area available to footer dialogs', () => {
  const viewportDescriptor = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  let viewport: EventTarget & { height: number; offsetTop: number; scale: number };

  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  });

  afterEach(() => {
    cleanup();
    if (viewportDescriptor) Object.defineProperty(window, 'visualViewport', viewportDescriptor);
    else Reflect.deleteProperty(window, 'visualViewport');
  });

  const dialogProps = { title: 'Select a series', onClose: jest.fn(), footer: <button type="button">Choose</button> };
  const children = <input aria-label="Search" defaultValue="A relevant title" />;

  function changeVisibleArea(event: 'resize' | 'scroll', changes: Partial<typeof viewport>) {
    act(() => {
      Object.assign(viewport, changes);
      viewport.dispatchEvent(new Event(event));
    });
  }

  it('follows the keyboard and a visual viewport pan, then restores the normal layout without replacing the field', () => {
    render(<FormDialog {...dialogProps}>{children}</FormDialog>);
    const overlay = screen.getByRole('dialog').parentElement!;
    const input = screen.getByRole('textbox');
    input.focus();

    changeVisibleArea('resize', { height: 414 });
    expect(overlay).toHaveStyle({ height: '414px', top: '0px' });
    changeVisibleArea('scroll', { offsetTop: 38 });
    expect(overlay).toHaveStyle({ height: '414px', top: '38px' });
    expect(input).toHaveFocus();
    expect(input).toHaveValue('A relevant title');

    changeVisibleArea('resize', { height: window.innerHeight, offsetTop: 0 });
    expect(overlay.style.height).toBe('');
    expect(overlay.style.top).toBe('');
    expect(screen.getByRole('textbox')).toBe(input);
  });

  it('reveals an already focused field on resize without fighting a viewport pan', () => {
    render(<FormDialog {...dialogProps}>{children}</FormDialog>);
    const input = screen.getByRole('textbox');
    const reveal = jest.fn();
    Object.defineProperty(input, 'scrollIntoView', { value: reveal });
    input.focus();

    changeVisibleArea('resize', { height: 414 });
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(input).toHaveFocus();

    changeVisibleArea('scroll', { offsetTop: 38 });
    expect(reveal).toHaveBeenCalledTimes(1);

    screen.getByRole('button', { name: 'Choose' }).focus();
    changeVisibleArea('resize', { height: 380 });
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('reveals a keyboard-focused control in a short sheet', () => {
    render(<FormDialog {...dialogProps} showCloseButton>{children}</FormDialog>);
    const close = screen.getByRole('button', { name: 'common.close' });
    const choose = screen.getByRole('button', { name: 'Choose' });
    const reveal = jest.fn();
    Object.defineProperty(close, 'scrollIntoView', { value: reveal });
    const matches = close.matches.bind(close);
    let keyboardFocus = false;
    jest.spyOn(close, 'matches').mockImplementation(selector => selector === ':focus-visible' ? keyboardFocus : matches(selector));
    choose.focus();
    changeVisibleArea('resize', { height: 175 });

    close.focus();
    expect(reveal).not.toHaveBeenCalled();
    choose.focus();
    keyboardFocus = true;
    close.focus();
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });

  it('leaves ordinary pinch zoom to the browser and fits when a keyboard also reduces the zoomed viewport', () => {
    render(<FormDialog {...dialogProps}>{children}</FormDialog>);
    const overlay = screen.getByRole('dialog').parentElement!;

    changeVisibleArea('resize', { height: window.innerHeight / 2, offsetTop: 48, scale: 2 });
    expect(overlay.style.height).toBe('');
    changeVisibleArea('resize', { height: window.innerHeight / 4 });
    expect(overlay).toHaveStyle({ height: `${window.innerHeight / 4}px`, top: '48px' });
  });

  it('reads the current viewport on reopen and stops listening while away or after unmount', () => {
    const add = jest.spyOn(viewport, 'addEventListener');
    const remove = jest.spyOn(viewport, 'removeEventListener');
    viewport.height = 390;
    const contents = (away = false) => <FormDialog {...dialogProps} away={away}>{children}</FormDialog>;
    const { rerender, unmount } = render(contents());
    const overlay = screen.getByRole('dialog').parentElement!;
    expect(overlay).toHaveStyle({ height: '390px' });

    rerender(contents(true));
    expect(overlay.style.height).toBe('');
    expect(remove).toHaveBeenCalledWith('resize', add.mock.calls.find(([event]) => event === 'resize')?.[1]);
    expect(remove).toHaveBeenCalledWith('scroll', add.mock.calls.find(([event]) => event === 'scroll')?.[1]);

    changeVisibleArea('resize', { height: 345, offsetTop: 21 });
    rerender(contents());
    expect(overlay).toHaveStyle({ height: '345px', top: '21px' });
    add.mockClear();
    remove.mockClear();
    unmount();
    expect(remove.mock.calls.map(([event]) => event)).toEqual(['resize', 'scroll']);
  });

  it('leaves dialogs without a footer on their existing layout', () => {
    viewport.height = 320;
    const { title, onClose } = dialogProps;
    render(<FormDialog title={title} onClose={onClose}>{children}</FormDialog>);
    const overlay = screen.getByRole('dialog').parentElement!;
    expect(overlay.style.height).toBe('');
  });
});

it.each([['with its actions in a band', <button key="save" type="button">Save</button>], ['without one', undefined]])('gives its words the width of a phone %s', (_, footer) => {
  render(<FormDialog title="New note" onClose={jest.fn()} footer={footer}><p>Words of the form</p></FormDialog>);
  // A window covers the page: its body alone is the margin.
  expect(sideSpace(screen.getByText('Words of the form'))).toBeLessThanOrEqual(SHELL_SIDE);
});
