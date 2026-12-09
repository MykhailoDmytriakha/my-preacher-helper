import { act, render, screen } from '@testing-library/react';
import React from 'react';

import { MoverBoard, MoverGap, MoverGripItem, moverContainerProps, useMoverItem, useMoverList, type MoverGripProps } from '@/mover/react';

/**
 * jsdom lays nothing out: every element the hand meets is given its rectangle by hand.
 *
 *   source (0,0 300×300): the card in the hand        list (400,0 300×300, takes «a» and «b»): x (0–90) · y (100–190)
 */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
const place = (element: Element | null, box: DOMRect) => { if (element) element.getBoundingClientRect = () => box; };
const pointer = (type: string, x: number, y: number) =>
  Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }), { pointerId: 1, pointerType: 'mouse' });
const press = (element: Element, x: number, y: number) => act(() => { element.dispatchEvent(pointer('pointerdown', x, y)); });
const moveTo = (x: number, y: number) => act(() => { window.dispatchEvent(pointer('pointermove', x, y)); });
const letGo = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
const container = (id: string) => document.querySelector(`[data-mover-container="${CSS.escape(id)}"]`) as HTMLElement;

afterEach(() => letGo());

describe('the gap a list draws', () => {
  function Card({ id, kind }: { id: string; kind: string }) {
    const { props } = useMoverItem(id, kind);
    return <div {...props} data-testid={`card-${id}`}>{id}</div>;
  }
  /** What a list of each kind would draw over the same container: its gap, as «before <id>» or «at the end». */
  function Views() {
    const ofA = useMoverList('list', 'a', ['x', 'y']);
    const ofB = useMoverList('list', 'b', ['x', 'y']);
    const say = (view: typeof ofA) => (view.gap ? `before ${view.gap.before ?? 'the end'}, ${view.gap.height}px` : 'none');
    return <p data-testid="views">{`a: ${say(ofA)} | b: ${say(ofB)}`}</p>;
  }
  function board(carriedKind: string) {
    render(
      <MoverBoard onPlace={jest.fn()}>
        <div {...moverContainerProps('source', carriedKind)}><Card id="carried" kind={carriedKind} /></div>
        <div {...moverContainerProps('list', 'a b')}><Card id="x" kind="a" /><Card id="y" kind="a" /></div>
        <Views />
      </MoverBoard>,
    );
    place(container('source'), rect(0, 0, 300, 300));
    place(screen.getByTestId('card-carried'), rect(0, 0, 300, 120));
    place(container('list'), rect(400, 0, 300, 300));
    place(screen.getByTestId('card-x'), rect(400, 0, 300, 90));
    place(screen.getByTestId('card-y'), rect(400, 100, 300, 90));
  }

  it('opens for a thing of the list\'s own kind, where the hand is', () => {
    board('a');
    expect(screen.getByTestId('views')).toHaveTextContent('a: none | b: none');
    press(screen.getByTestId('card-carried'), 150, 60);
    moveTo(150, 80);
    // Upper half of «y»: before it.
    moveTo(550, 120);
    expect(screen.getByTestId('views')).toHaveTextContent('a: before y, 120px | b: none');
  });

  it('opens no gap for a thing of another kind carried over the same container', () => {
    board('b');
    press(screen.getByTestId('card-carried'), 150, 60);
    moveTo(150, 80);
    moveTo(550, 120);
    expect(screen.getByTestId('views')).toHaveTextContent('a: none | b: before y, 120px');
  });
});

describe('a card lifted by its grip', () => {
  const seen: Array<MoverGripProps | null> = [];
  function Row({ disabled = false, as }: { disabled?: boolean; as?: 'div' | 'li' }) {
    return (
      <MoverGripItem id="row" kind="point" disabled={disabled} as={as} data-testid="row" className="pb-4">
        {(grip) => {
          seen.push(grip);
          return (
            <>
              <button type="button" data-testid="grip" {...(grip ?? {})}>≡</button>
              <p data-testid="text">Point text <button type="button">Edit</button></p>
            </>
          );
        }}
      </MoverGripItem>
    );
  }
  function board(row: React.ReactNode, onLift = jest.fn()) {
    render(
      <MoverBoard onPlace={jest.fn()} onLift={onLift}>
        <div {...moverContainerProps('points', 'point')}>{row}</div>
      </MoverBoard>,
    );
    place(container('points'), rect(0, 0, 300, 300));
    place(screen.getByTestId('row'), rect(0, 0, 300, 120));
    return onLift;
  }
  beforeEach(() => { seen.length = 0; });

  it('lifts from its grip, a button though it is', () => {
    const onLift = board(<Row />);
    press(screen.getByTestId('grip'), 10, 10);
    moveTo(10, 60);
    expect(onLift).toHaveBeenCalledWith(expect.objectContaining({ id: 'row', kind: 'point', height: 120 }));
    expect(screen.getByTestId('row')).not.toBeVisible();
  });

  it('does not lift from anywhere else on the card: its text and its own buttons stay theirs', () => {
    const onLift = board(<Row />);
    press(screen.getByTestId('text'), 150, 60);
    moveTo(150, 120);
    press(screen.getByRole('button', { name: 'Edit' }), 150, 60);
    moveTo(150, 120);
    expect(onLift).not.toHaveBeenCalled();
    expect(screen.getByTestId('row')).toHaveAttribute('data-mover-item', 'row');
    expect(screen.getByTestId('row')).toHaveClass('pb-4');
  });

  it('gives its children no grip while it cannot be lifted, and nothing on it lifts', () => {
    const onLift = board(<Row disabled />);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(grip => grip === null)).toBe(true);
    press(screen.getByTestId('grip'), 10, 10);
    moveTo(10, 60);
    press(screen.getByTestId('row'), 150, 60);
    moveTo(150, 120);
    expect(onLift).not.toHaveBeenCalled();
  });

  it('gives its children no grip off a board', () => {
    render(<Row />);
    expect(seen.every(grip => grip === null)).toBe(true);
    expect(screen.getByTestId('row')).toHaveAttribute('data-mover-item', 'row');
  });

  it('marks its grip for the swipe-back gesture to leave alone, and is drawn as the element it is asked to be', () => {
    board(<ul><Row as="li" /></ul>);
    expect(screen.getByTestId('row').tagName).toBe('LI');
    expect(screen.getByTestId('grip')).toHaveAttribute('data-gesture-ignore', 'true');
  });
});

describe('a board that goes away', () => {
  function Card() {
    const { props } = useMoverItem('card', 'thought');
    return <div {...props} data-testid="card">Card</div>;
  }
  const board = (onEnd: jest.Mock) => {
    const view = render(<MoverBoard onPlace={jest.fn()} onEnd={onEnd}><div {...moverContainerProps('lane', 'thought')}><Card /></div></MoverBoard>);
    place(container('lane'), rect(0, 0, 300, 300));
    place(screen.getByTestId('card'), rect(0, 0, 300, 90));
    return view;
  };

  it('tells the page the carry is over when it goes away with a thing in the hand, so what the page holds for it is let go', () => {
    const onEnd = jest.fn();
    const { unmount } = board(onEnd);
    press(screen.getByTestId('card'), 150, 40);
    moveTo(150, 80);
    unmount();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith(expect.objectContaining({ id: 'card', kind: 'thought' }), false);
  });

  it('says nothing when it goes away with nothing in the hand', () => {
    const onEnd = jest.fn();
    const { unmount } = board(onEnd);
    press(screen.getByTestId('card'), 150, 40);
    unmount();
    expect(onEnd).not.toHaveBeenCalled();
  });
});

describe('the room a carried thing leaves', () => {
  it('keeps the spacing a card carries inside itself clear below the dashed box', () => {
    const { container: host } = render(<MoverGap height={106} inset={16} />);
    const gap = host.querySelector('[data-mover-gap]') as HTMLElement;
    expect(gap.style.height).toBe('106px');
    expect(gap.style.paddingBottom).toBe('16px');
    expect(gap).not.toHaveClass('border-dashed');
    expect(gap.firstElementChild).toHaveClass('h-full', 'border-dashed');
  });

  it('is the dashed box itself without an inset', () => {
    const { container: host } = render(<MoverGap height={90} className="mb-0.5" />);
    const gap = host.querySelector('[data-mover-gap]') as HTMLElement;
    expect(gap.style.height).toBe('90px');
    expect(gap.style.paddingBottom).toBe('');
    expect(gap).toHaveClass('border-dashed', 'mb-0.5');
    expect(gap.children).toHaveLength(0);
  });
});
