import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { LEAVE_MS, usePageGestures } from '@/components/navigation/gestures/usePageGestures';
import SortableItem from '@/components/SortableItem';
import { MoverBoard, moverContainerProps } from '@/mover/react';
import { recordDiagnostic } from '@/utils/appDiagnostics';

jest.mock('@/utils/appDiagnostics', () => ({ recordDiagnostic: jest.fn() }));

/**
 * The page's swipe-back and a thought card on the structure board, with the real gesture code (driven as in
 * `PageGestures.test.tsx`). A finger on a card that lifts belongs to the card: one sideways move must not both drop the
 * thought and leave the page. A card that does not lift is page like any other.
 */
const touch = (x: number, y: number) => ({ clientX: x, clientY: y, identifier: 1 });
function swipe(target: Element) {
  fireEvent.touchStart(target, { touches: [touch(200, 105)], changedTouches: [touch(200, 105)] });
  fireEvent.touchMove(target, { touches: [touch(320, 105)], changedTouches: [touch(320, 105)] });
  fireEvent.touchEnd(target, { touches: [], changedTouches: [touch(320, 105)] });
  act(() => { jest.advanceTimersByTime(LEAVE_MS); });
}

function Board({ back }: { back: () => void }) {
  usePageGestures({ routeKey: '/sermons/sermon/structure', enabled: true, onBack: back });
  return (
    <MoverBoard onPlace={jest.fn()}>
      <div {...moverContainerProps('lane', 'thought')}>
        <SortableItem item={{ id: 'free', content: 'A thought that lifts', customTagNames: [] }} containerId="main" />
        <SortableItem item={{ id: 'held', content: 'A locked thought', customTagNames: [], isLocked: true }} containerId="main" isLocked />
      </div>
    </MoverBoard>
  );
}

describe('the swipe-back and a thought card', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(recordDiagnostic).mockClear();
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    Object.defineProperty(window.history, 'length', { configurable: true, value: 2 });
    window.matchMedia = jest.fn().mockImplementation(query => ({ matches: query === '(display-mode: standalone)' }));
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
  });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

  it('never starts on a card that lifts, and starts on a locked one as on any page', () => {
    const back = jest.fn();
    render(<Board back={back} />);

    swipe(screen.getByText('A thought that lifts'));
    expect(back).not.toHaveBeenCalled();
    expect(recordDiagnostic).toHaveBeenCalledWith('gesture', { source: 'start', result: 'blocked', code: 'control' });

    swipe(screen.getByText('A locked thought'));
    expect(back).toHaveBeenCalledTimes(1);
  });
});
