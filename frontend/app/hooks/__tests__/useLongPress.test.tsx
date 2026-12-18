import { act, fireEvent, render, screen } from '@testing-library/react';

import { LONG_PRESS_MS, useLongPress } from '@/hooks/useLongPress';

function Tile({ onPress, onLongPress, onArm, openAt }: { onPress: () => void; onLongPress?: () => void; onArm?: () => boolean | void; openAt?: 'lift' | 'hold' }) {
  const { state, handlers } = useLongPress({ onPress, onLongPress, onArm, openAt });
  return <button type="button" data-state={state} {...handlers}>tile</button>;
}

// jsdom has no PointerEvent, and fireEvent.pointerDown would drop clientX and pointerType: a mouse event
// under the pointer's name keeps the place, and says which pointer it is (as `marks.test.tsx` does).
function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', init: { clientX?: number; clientY?: number; button?: number; pointerType?: string; pointerId?: number } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.clientX ?? 10, clientY: init.clientY ?? 10, button: init.button ?? 0 });
  Object.defineProperties(event, { pointerType: { value: init.pointerType ?? 'touch' }, pointerId: { value: init.pointerId ?? 1 } });
  fireEvent(target, event);
}

const press = (tile: HTMLElement, at = { clientX: 10, clientY: 10 }) => pointer(tile, 'pointerdown', at);
/** A pointer's click counts its clicks (`detail` 1); a key's click (Enter, Space) has none (`detail` 0). */
const click = (tile: HTMLElement) => fireEvent.click(tile, { detail: 1 });

describe('useLongPress', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('does the press on a short tap, never the long action', () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS - 100); });
    fireEvent.pointerUp(tile);
    click(tile);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).not.toHaveBeenCalled();
    expect(tile).toHaveAttribute('data-state', 'idle');
  });

  it('fills while held, and does the long action when the finger lifts after half a second — the click after it is no press', () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile);
    expect(tile).toHaveAttribute('data-state', 'holding');
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    expect(tile).toHaveAttribute('data-state', 'armed');
    // Still held: nothing opens under the finger yet.
    expect(onLongPress).not.toHaveBeenCalled();

    fireEvent.pointerUp(tile);
    click(tile);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('gives a hold up when the finger moves away — it is scrolling the grid — and takes the click after it for no press', () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile, { clientX: 10, clientY: 10 });
    pointer(tile, 'pointermove', { clientX: 10, clientY: 40 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS + 100); });
    fireEvent.pointerUp(tile);
    // A mouse still clicks where it was lifted: moved away is changed mind (Codex review, 2026-10-23).
    click(tile);

    expect(onLongPress).not.toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();
    expect(tile).toHaveAttribute('data-state', 'idle');

    // The next press is a press again.
    press(tile);
    fireEvent.pointerUp(tile);
    click(tile);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('takes a press that left the button and came back for no press, but a touch leaving after its lift for one', () => {
    const onPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={jest.fn()} />);
    const tile = screen.getByRole('button');

    press(tile);
    fireEvent.pointerLeave(tile);
    fireEvent.pointerUp(tile);
    click(tile);
    expect(onPress).not.toHaveBeenCalled();

    // A finger: up, then leave, then the click.
    press(tile);
    fireEvent.pointerUp(tile);
    fireEvent.pointerLeave(tile);
    click(tile);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('keeps a hold through the small shake of a finger', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile, { clientX: 10, clientY: 10 });
    pointer(tile, 'pointermove', { clientX: 14, clientY: 13 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    fireEvent.pointerUp(tile);

    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  // BUG-20261215-pencil-hold-dropped-at-lift: the owner's iPad reports (15.12–18.12) — a Pencil held about a second gave the
  // counted hold up at 10.1–14.4 px, each time as it lifted.
  it('keeps a counted hold through the drift of the lifting hand, and gives it up past that', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile, { clientX: 10, clientY: 10 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointermove', { clientX: 20, clientY: 20, pointerType: 'pen' });
    pointer(tile, 'pointerup', { clientX: 20, clientY: 20, pointerType: 'pen' });
    expect(onLongPress).toHaveBeenCalledTimes(1);

    press(tile, { clientX: 10, clientY: 10 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointermove', { clientX: 10, clientY: 40, pointerType: 'pen' });
    pointer(tile, 'pointerup', { clientX: 10, clientY: 40, pointerType: 'pen' });
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  // Codex review, 17.12: a mouse does not drift as it is let go, and a move only the lift reports still counts.
  it('keeps the first limit for a mouse after the hold\'s time, and judges a move that only the lift reports', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    pointer(tile, 'pointerdown', { clientX: 10, clientY: 10, pointerType: 'mouse' });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointermove', { clientX: 10, clientY: 30, pointerType: 'mouse' });
    pointer(tile, 'pointerup', { clientX: 10, clientY: 30, pointerType: 'mouse' });
    expect(onLongPress).not.toHaveBeenCalled();

    press(tile, { clientX: 10, clientY: 10 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointerup', { clientX: 10, clientY: 50 });
    expect(onLongPress).not.toHaveBeenCalled();

    // A pointer that does not say what it is gets no drift either (Codex review, second round).
    pointer(tile, 'pointerdown', { clientX: 10, clientY: 10, pointerType: '' });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointerup', { clientX: 10, clientY: 30, pointerType: '' });
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('takes the same small move before the hold\'s time for no hold: it is the start of a scroll or a stroke', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile, { clientX: 10, clientY: 10 });
    pointer(tile, 'pointermove', { clientX: 10, clientY: 22 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointerup', { clientX: 10, clientY: 22 });

    expect(onLongPress).not.toHaveBeenCalled();
    expect(tile).toHaveAttribute('data-state', 'idle');
  });

  it('gives a hold up when the browser takes the touch for a scroll, or the finger leaves the button', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    press(tile);
    fireEvent.pointerCancel(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    fireEvent.pointerUp(tile);
    press(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    fireEvent.pointerLeave(tile);
    fireEvent.pointerUp(tile);

    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('turns the system\'s own long press off on the button, and takes no hold from a right click', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    expect(fireEvent.contextMenu(tile)).toBe(false);
    pointer(tile, 'pointerdown', { pointerType: 'mouse', button: 2 });
    expect(tile).toHaveAttribute('data-state', 'idle');
  });

  it('takes a key\'s click for a press even right after a press dragged off the button sent no click of its own', () => {
    const onPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={jest.fn()} />);
    const tile = screen.getByRole('button');

    press(tile, { clientX: 10, clientY: 10 });
    pointer(tile, 'pointermove', { clientX: 10, clientY: 60 });
    // Lifted outside the button: no click comes. Then Enter on it.
    fireEvent.click(tile, { detail: 0 });

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('takes a click long after a hold for a press again', () => {
    const onPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={jest.fn()} />);
    const tile = screen.getByRole('button');

    press(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    const lift = new MouseEvent('pointerup', { bubbles: true });
    fireEvent(tile, lift);
    const later = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    Object.defineProperty(later, 'timeStamp', { value: lift.timeStamp + 1000 });
    fireEvent(tile, later);

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each(['touch', 'mouse'])('takes a separate new %s press immediately after a hold', pointerType => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');
    pointer(tile, 'pointerdown', { pointerType });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    pointer(tile, 'pointerup', { pointerType });
    click(tile);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(20); });
    pointer(tile, 'pointerdown', { pointerType });
    pointer(tile, 'pointerup', { pointerType });
    click(tile);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('is an ordinary button without a long action: the press, and the system menu left alone', () => {
    const onPress = jest.fn();
    render(<Tile onPress={onPress} />);
    const tile = screen.getByRole('button');

    press(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS * 2); });
    click(tile);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(tile).toHaveAttribute('data-state', 'idle');
    expect(fireEvent.contextMenu(tile)).toBe(true);
  });

  // Codex review, 01.11: a grip let go over the text bubbled its lift to the text's hold, which a second finger had armed on
  // another verse, and the hold was done — the first verse of a passage came off.
  it('is ended only by its own pointer: another finger lifted or moved meanwhile does not finish or give up the hold', () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    render(<Tile onPress={onPress} onLongPress={onLongPress} />);
    const tile = screen.getByRole('button');

    pointer(tile, 'pointerdown', { pointerId: 3 });
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS + 50); });
    pointer(tile, 'pointermove', { pointerId: 2, clientY: 200 });
    pointer(tile, 'pointerup', { pointerId: 2 });
    expect(onLongPress).not.toHaveBeenCalled();
    expect(tile).toHaveAttribute('data-state', 'armed');
    pointer(tile, 'pointerup', { pointerId: 3 });
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  // A Pencil's hold (the owner, 2026-11-02): the stroke it began decides at the hold's time whether it was a hold after all.
  it('asks at the hold\'s time, before drawing it, and a "no" gives the hold up — the lift does nothing then', () => {
    const onLongPress = jest.fn();
    const onArm = jest.fn(() => false);
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} onArm={onArm} />);
    const tile = screen.getByRole('button');
    press(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    expect(onArm).toHaveBeenCalledTimes(1);
    expect(tile).toHaveAttribute('data-state', 'idle');
    fireEvent.pointerUp(tile);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('arms as before when the question says yes', () => {
    const onLongPress = jest.fn();
    render(<Tile onPress={jest.fn()} onLongPress={onLongPress} onArm={() => true} />);
    const tile = screen.getByRole('button');
    press(tile);
    act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
    expect(tile).toHaveAttribute('data-state', 'armed');
    fireEvent.pointerUp(tile);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  // The owner, 2026-12-17: «должно сразу показать контекстное меню, пока ещё даже Pencil касается, а не на отрыве».
  describe('openAt: hold — the long action the moment the hold\'s time runs', () => {
    it('does it once, before the lift, and nothing the pointer does after undoes or repeats it', () => {
      const onLongPress = jest.fn();
      const onPress = jest.fn();
      render(<Tile onPress={onPress} onLongPress={onLongPress} openAt="hold" />);
      const tile = screen.getByRole('button');

      pointer(tile, 'pointerdown', { clientX: 10, clientY: 10, pointerType: 'pen' });
      act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
      expect(onLongPress).toHaveBeenCalledTimes(1);
      pointer(tile, 'pointermove', { clientX: 200, clientY: 200, pointerType: 'pen' });
      fireEvent.pointerCancel(tile);
      pointer(tile, 'pointerup', { clientX: 200, clientY: 200, pointerType: 'pen' });
      click(tile);
      expect(onLongPress).toHaveBeenCalledTimes(1);
      expect(onPress).not.toHaveBeenCalled();
    });

    it('takes the lift\'s click for no press however long the pointer stayed down after the action', () => {
      const onLongPress = jest.fn();
      const onPress = jest.fn();
      render(<Tile onPress={onPress} onLongPress={onLongPress} openAt="hold" />);
      const tile = screen.getByRole('button');

      press(tile);
      act(() => { jest.advanceTimersByTime(LONG_PRESS_MS + 3000); });
      pointer(tile, 'pointerup');
      click(tile);
      expect(onPress).not.toHaveBeenCalled();
      expect(onLongPress).toHaveBeenCalledTimes(1);
    });

    it('still gives a hold up that moved before its time, and does nothing then', () => {
      const onLongPress = jest.fn();
      render(<Tile onPress={jest.fn()} onLongPress={onLongPress} openAt="hold" />);
      const tile = screen.getByRole('button');

      press(tile, { clientX: 10, clientY: 10 });
      pointer(tile, 'pointermove', { clientX: 10, clientY: 30 });
      act(() => { jest.advanceTimersByTime(LONG_PRESS_MS); });
      expect(onLongPress).not.toHaveBeenCalled();
    });
  });
});
