import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import '@testing-library/jest-dom';
import ModeToggle, { type ModeToggleProps, type SermonMode } from '@/components/navigation/ModeToggle';

// Real portals preserve the Listbox context; the global portal mock creates a separate root.
jest.unmock('react-dom');

const props: ModeToggleProps = {
  currentMode: 'raw',
  onSetMode: jest.fn(),
  tSwitchToClassic: 'Switch to classic',
  tSwitchToPrep: 'Switch to preparation',
  tPrepLabel: 'Preparation',
  tClassicLabel: 'Classic',
  tRawLabel: 'Scratch notes',
};

function resize(width: number) {
  act(() => {
    window.innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  });
}

function ControlledToggle() {
  const [mode, setMode] = React.useState<SermonMode>('raw');
  return <ModeToggle {...props} currentMode={mode} onSetMode={setMode} />;
}

describe('ModeToggle compact menu', () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    jest.clearAllMocks();
    resize(390);
  });

  afterEach(() => resize(originalWidth));

  it('expands all modes, selects one, and collapses to the new current mode', async () => {
    const user = userEvent.setup();
    render(<ControlledToggle />);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('option', { name: 'Scratch notes' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: 'Classic' }));
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Classic' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('dismisses with Escape, and offers preparation as an ordinary mode — no beta, no lock (the owner, 2026-10-31)', async () => {
    const user = userEvent.setup();
    render(<ControlledToggle />);
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    const prep = screen.getByRole('option', { name: 'Preparation' });
    expect(prep).not.toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText('beta')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveFocus();
  });

  it('opens the compact options without waiting for an animation frame', async () => {
    const user = userEvent.setup();
    const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    try {
      render(<ControlledToggle />);
      const button = screen.getByRole('button', { name: 'Scratch notes' });
      await user.click(button);

      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('listbox')).not.toHaveAttribute('data-closed');
      expect(screen.getAllByRole('option')).toHaveLength(3);
    } finally {
      frame.mockRestore();
    }
  });

  it('preserves selection when resizing between menu and desktop segments', async () => {
    const user = userEvent.setup();
    render(<ControlledToggle />);
    resize(639);
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    resize(640);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    resize(390);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Classic' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the keyboard on the chosen mode when it changes its shape, its list open or not', async () => {
    const user = userEvent.setup();
    render(<ControlledToggle />);
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    resize(640);
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveFocus();
    resize(390);
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveFocus();
  });

  it('leaves the keyboard where it is when the switcher did not have it', () => {
    render(<><ControlledToggle /><input aria-label="Text" /></>);
    act(() => screen.getByLabelText('Text').focus());
    resize(640);
    expect(screen.getByLabelText('Text')).toHaveFocus();
  });

  it('adapts to the space left by neighboring controls without losing selection', async () => {
    const user = userEvent.setup();
    const originalObserver = globalThis.ResizeObserver;
    const observations: { target: Element; callback: ResizeObserverCallback }[] = [];
    globalThis.ResizeObserver = class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) { observations.push({ target, callback: this.callback }); }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    resize(1280);
    const { container, unmount } = render(<ControlledToggle />);
    try {
      const wrapper = container.firstElementChild!;
      const observer = observations.find(({ target }) => target === wrapper)!;
      const setAvailableWidth = (width: number) => act(() => {
        Object.defineProperty(wrapper, 'clientWidth', { configurable: true, value: width });
        observer.callback([], {} as ResizeObserver);
      });
      setAvailableWidth(420);
      expect(screen.getAllByRole('button')).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
      await user.click(screen.getByRole('option', { name: 'Classic' }));
      setAvailableWidth(560);
      expect(screen.getAllByRole('button')).toHaveLength(3);
      expect(screen.getByRole('button', { name: 'Classic' })).toHaveAttribute('aria-pressed', 'true');
      setAvailableWidth(420);
      expect(screen.getByRole('button', { name: 'Classic' })).toHaveAttribute('aria-haspopup', 'listbox');
    } finally {
      unmount();
      globalThis.ResizeObserver = originalObserver;
    }
  });

  it('supports keyboard selection and outside dismissal', async () => {
    const user = userEvent.setup();
    render(<><ControlledToggle /><button>Outside</button></>);
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    await user.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Classic' })).toBeInTheDocument();
  });
});

describe('ModeToggle answers the press', () => {
  const originalWidth = window.innerWidth;
  beforeEach(() => { jest.clearAllMocks(); resize(1280); });
  afterEach(() => resize(originalWidth));

  it('at once, while the page has not drawn the mode yet; then follows the page', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ModeToggle {...props} />);
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    expect(screen.getByRole('button', { name: 'Classic' })).toHaveAttribute('aria-pressed', 'true');
    // Pressed again out of impatience: one step of history, not two.
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    expect(props.onSetMode).toHaveBeenCalledTimes(1);
    // Changed their mind before the page answered: the mode still on the page can be asked for.
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    expect(props.onSetMode).toHaveBeenLastCalledWith('raw');
    rerender(<ModeToggle {...props} currentMode="prep" />);
    expect(screen.getByRole('button', { name: 'Preparation' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('gives the page\'s own mode back when the person goes Back before the page drew the one asked for', async () => {
    const user = userEvent.setup();
    render(<ModeToggle {...props} />);
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says nothing for the mode already on', async () => {
    const user = userEvent.setup();
    render(<ModeToggle {...props} />);
    await user.click(screen.getByRole('button', { name: 'Scratch notes' }));
    expect(props.onSetMode).not.toHaveBeenCalled();
  });

  it('keeps a finger that slides a little: no scroll and no way back starts on it', () => {
    render(<ModeToggle {...props} />);
    expect(screen.getByRole('button', { name: 'Classic' }).closest('.touch-none')).not.toBeNull();
    resize(390);
    expect(screen.getByRole('button', { name: 'Scratch notes' })).toHaveClass('touch-none');
  });
});
