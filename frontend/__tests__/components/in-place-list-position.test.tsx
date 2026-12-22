import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import ChurchField from '@/components/church/ChurchField';
import SermonPointSelector from '@/components/SermonPointSelector';
import ThoughtFilterControls from '@/components/sermon/ThoughtFilterControls';
import { ThoughtOutlineField } from '@/components/thought/ThoughtOutlineField';
import { ThoughtOptionsMenu } from '@/components/ThoughtOptionsMenu';

import type { SermonOutline, Thought } from '@/models/models';

jest.mock('@/hooks/useUserChurches', () => ({ useUserChurches: () => ({
  availableChurches: ['Grace', 'Bethany', 'Hope'].map((name, n) => ({ id: `c${n}`, name, city: 'Kyiv' })), loading: false, error: null }) }));

/**
 * The owner's folded phone, 2026-12-19: 368 × 821, the last thought of the page. jsdom lays nothing out,
 * so the boxes are given here: the button where the test puts it, the list where its own styles put it.
 */
const PHONE = { width: 368, height: 821 };
const NAV_HEIGHT = 81;
const outline: SermonOutline = {
  introduction: [{ id: 'p1', text: 'A new life from Monday' }, { id: 'p2', text: 'What zeal is' }],
  main: [{ id: 'p3', text: 'The zeal of the prodigal son' }], conclusion: [],
};
const thought = { id: 't1', text: 'The prodigal son', tags: [], date: '2026-12-19T19:27:00Z', outlinePointId: 'p1' } as unknown as Thought;

let triggerTop = 0;
let natural = 400;
let ownCap = 240;
let pageTop = 0;
const initial = { width: window.innerWidth, height: window.innerHeight };
const size = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true, writable: true });
};
const box = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, right: left + width, top, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) });
const TRIGGER_HEIGHT = 34;
const isList = (element: HTMLElement) => element.classList.contains('absolute') && element.classList.contains('shadow-lg');
const listHeight = (element: HTMLElement) => {
  const inline = Number.parseFloat(element.style.maxHeight);
  return Math.min(natural, Number.isFinite(inline) ? inline : element.classList.contains('max-h-60') ? ownCap : Infinity);
};
const measured = (element: HTMLElement): DOMRect => {
  if (element.tagName === 'HTML') return box(0, pageTop, PHONE.width, 1994);
  if (element.tagName === 'NAV') return box(0, 0, PHONE.width, NAV_HEIGHT);
  if (element.tagName === 'BUTTON' && element.hasAttribute('aria-expanded')) return box(32, triggerTop, 240, TRIGGER_HEIGHT);
  if (element.dataset.testid === 'thought-filter-button') return box(32, triggerTop, 240, TRIGGER_HEIGHT);
  if (isList(element)) {
    // Moved by its own offset and never by `translate`, which would leave its old place in the page's height.
    expect(Number.parseFloat(element.style.translate?.split(/\s+/)[1] ?? '') || 0).toBe(0);
    const shift = Number.parseFloat(element.style.marginTop) || 0;
    return box(32, triggerTop + TRIGGER_HEIGHT + 8 + shift, 250, listHeight(element));
  }
  if (element.classList.contains('relative') && element.querySelector('button[aria-expanded], input[aria-expanded]')) return box(32, triggerTop, 240, TRIGGER_HEIGHT);
  return box(0, 0, 0, 0);
};

beforeEach(() => {
  triggerTop = 735; natural = 400; ownCap = 240; pageTop = 0; size(PHONE.width, PHONE.height);
  const computed = window.getComputedStyle.bind(window);
  jest.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = computed(element, pseudo);
    const list = element as HTMLElement;
    if (!isList(list) || !list.classList.contains('max-h-60') || list.style.maxHeight) return style;
    return new Proxy(style, { get: (target, key) => key === 'maxHeight' ? `${ownCap}px` : Reflect.get(target, key) });
  });
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return measured(this); });
  jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return isList(this) ? natural : 0; });
});
afterEach(() => { jest.restoreAllMocks(); size(initial.width, initial.height); });

const expectInSight = (list: HTMLElement) => {
  const rect = list.getBoundingClientRect();
  expect(rect.height).toBeGreaterThan(100);
  expect(rect.bottom).toBeLessThanOrEqual(PHONE.height);
  expect(rect.top).toBeGreaterThanOrEqual(0);
  // It never lies over the button that opened it.
  expect(rect.bottom <= triggerTop || rect.top >= triggerTop + TRIGGER_HEIGHT).toBe(true);
};
const listOf = (child: HTMLElement) => {
  let element: HTMLElement | null = child;
  while (element && !isList(element)) element = element.parentElement;
  return element!;
};
const openPoints = async (onChange = jest.fn().mockResolvedValue(undefined)) => {
  render(<><nav style={{ position: 'sticky' }} /><SermonPointSelector thought={thought} sermonOutline={outline} onSermonPointChange={onChange} /></>);
  const chip = screen.getByRole('button', { name: /A new life from Monday/ });
  fireEvent.click(chip);
  return { chip, list: listOf(await screen.findByText('What zeal is')), onChange };
};

it('opens the points of the last thought in sight, above a button at the foot of the phone', async () => {
  const { list } = await openPoints();
  expectInSight(list);
});

it('keeps the points below their button while there is room for them', async () => {
  triggerTop = 200;
  const { list } = await openPoints();
  expect(list.getBoundingClientRect().top).toBe(242);
});

it('leaves a long list its own height and lets it scroll inside itself', async () => {
  triggerTop = 200; natural = 1400;
  const { list } = await openPoints();
  expect(list.getBoundingClientRect().height).toBe(240);
  expect(list.scrollHeight).toBeGreaterThan(list.getBoundingClientRect().height);
});

it('does not open the points under the app bar on a phone turned on its side', async () => {
  size(821, 368); triggerTop = 215;
  const { list } = await openPoints();
  expect(list.getBoundingClientRect().top).toBeGreaterThanOrEqual(NAV_HEIGHT);
});

it('keeps the side it opened on while the page is scrolled under it, and leaves the screen with its button', async () => {
  const { list } = await openPoints();
  triggerTop = 420; fireEvent.scroll(document);
  // Room has come below as well; the list does not jump over its button for it.
  expect(list.getBoundingClientRect().bottom).toBe(412);
  triggerTop = -300; fireEvent.scroll(document);
  expect(list.getBoundingClientRect().bottom).toBeLessThan(0);
});

it('closes the points on Escape and gives the keyboard back to their button', async () => {
  const onWindowKey = jest.fn();
  window.addEventListener('keydown', onWindowKey);
  const { chip } = await openPoints();
  const option = screen.getByText('What zeal is');
  act(() => option.focus());
  fireEvent.keyDown(option, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByText('What zeal is')).toBeNull());
  expect(chip).toHaveFocus();
  // A window around the list does not close with it.
  expect(onWindowKey).not.toHaveBeenCalled();
  window.removeEventListener('keydown', onWindowKey);
});

it('gives the keyboard back to the button after a choice, and leaves it alone after a press outside', async () => {
  const { chip, onChange } = await openPoints();
  const option = screen.getByText('What zeal is');
  act(() => option.focus());
  fireEvent.click(option);
  await waitFor(() => expect(screen.queryByText('What zeal is')).toBeNull());
  expect(onChange).toHaveBeenCalledWith('p2', null);
  expect(chip).toHaveFocus();
  act(() => chip.blur());
  fireEvent.click(chip);
  await screen.findByText('What zeal is');
  fireEvent.mouseDown(document.body);
  await waitFor(() => expect(screen.queryByText('What zeal is')).toBeNull());
  expect(chip).not.toHaveFocus();
});

it('leaves Escape to a window opened over the list', async () => {
  await openPoints();
  const window_ = document.createElement('div');
  window_.setAttribute('aria-modal', 'true');
  document.body.append(window_);
  const onWindowKey = jest.fn();
  window.addEventListener('keydown', onWindowKey);
  fireEvent.keyDown(window_, { key: 'Escape' });
  expect(onWindowKey).toHaveBeenCalledTimes(1);
  expect(screen.getByText('What zeal is')).toBeInTheDocument();
  window.removeEventListener('keydown', onWindowKey);
  window_.remove();
});

it('gives the keyboard back once a choice closed by Escape has been saved', async () => {
  let saved: () => void = () => undefined;
  const { chip } = await openPoints(jest.fn(() => new Promise<void>(resolve => { saved = resolve; })));
  const option = screen.getByText('What zeal is');
  act(() => option.focus());
  fireEvent.click(option);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(chip).toBeDisabled();
  await act(async () => { saved(); });
  expect(chip).toBeEnabled();
  expect(chip).toHaveFocus();
});

it('opens the same points in sight in the thought window', () => {
  render(<ThoughtOutlineField sermonOutline={outline} outlinePointId="p1" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expectInSight(listOf(screen.getByText('What zeal is')));
});

it('keeps its room in a window over a page that was scrolled before the window held it still', () => {
  triggerTop = 200; pageTop = -1173;
  // The open window locks the page by hidden overflow on `<html>`, whose box then starts far above the screen.
  document.documentElement.style.overflowY = 'hidden';
  const page = jest.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(PHONE.height);
  render(<ThoughtOutlineField sermonOutline={outline} outlinePointId="p1" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(listOf(screen.getByText('What zeal is')).getBoundingClientRect().height).toBe(240);
  page.mockRestore();
  document.documentElement.style.overflowY = '';
});

it('keeps a list tall enough to choose from in a window too low for it, and scrolls the window to it', () => {
  size(PHONE.width, 180); triggerTop = 70;
  const scrollTo = jest.fn();
  HTMLElement.prototype.scrollIntoView = scrollTo;
  render(<ThoughtOutlineField sermonOutline={outline} outlinePointId="p1" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  const list = listOf(screen.getByText('What zeal is')).getBoundingClientRect();
  expect(list.height).toBeGreaterThanOrEqual(96);
  expect(list.top).toBe(112);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  fireEvent.scroll(document);
  // Once, on opening: after that the person scrolls the window.
  expect(scrollTo).toHaveBeenCalledTimes(1);
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
});

it("opens a thought's own menu in sight on the last card", () => {
  natural = 130;
  render(<ThoughtOptionsMenu thoughtText="The prodigal son" onEdit={jest.fn()} onDelete={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expectInSight(screen.getByRole('menu'));
});

it('opens the churches in sight when their field stands low in a form', () => {
  render(<ChurchField onChange={jest.fn()} />);
  fireEvent.focus(screen.getByRole('combobox'));
  expectInSight(screen.getByRole('listbox'));
});

it('opens the filter of the thoughts in sight', () => {
  natural = 520;
  const Filter = () => {
    const button = React.useRef<HTMLButtonElement>(null);
    return <div className="relative"><button ref={button} data-testid="thought-filter-button">Filter</button>
      <ThoughtFilterControls isOpen setIsOpen={jest.fn()} viewFilter="all" setViewFilter={jest.fn()} structureFilter="all" setStructureFilter={jest.fn()}
        tagFilters={[]} toggleTagFilter={jest.fn()} resetFilters={jest.fn()} sortOrder="date" setSortOrder={jest.fn()} allowedTags={[]} buttonRef={button} /></div>;
  };
  render(<Filter />);
  expectInSight(screen.getByTestId('thought-filter-controls'));
});
