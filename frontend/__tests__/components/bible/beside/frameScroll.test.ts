import { bringIntoFrame, keepScrollInFrame } from '@/components/bible/beside/frameScroll';

const at = (element: Element, top: number, height: number) => {
  element.getBoundingClientRect = () => ({ top, bottom: top + height, left: 0, right: 100, width: 100, height }) as DOMRect;
};
const nativeScroll = Element.prototype.scrollIntoView;
const nativeFocus = HTMLElement.prototype.focus;
let page: jest.Mock;

beforeEach(() => {
  page = jest.fn();
  window.scrollTo = page as typeof window.scrollTo;
  document.body.innerHTML = '<div id="pane" style="overflow-y: auto"><button id="verse">1</button></div>';
  const pane = document.getElementById('pane') as HTMLElement;
  Object.defineProperties(pane, { scrollHeight: { value: 900 }, clientHeight: { value: 300 }, clientWidth: { value: 100 }, clientTop: { value: 0 } });
  pane.scrollTo = jest.fn();
  at(pane, 50, 300);
});
afterEach(() => {
  Element.prototype.scrollIntoView = nativeScroll;
  HTMLElement.prototype.focus = nativeFocus;
});
const pane = () => document.getElementById('pane') as HTMLElement;
const verse = () => document.getElementById('verse') as HTMLElement;

it('brings a verse to the top, the middle or the nearest edge of its pane', () => {
  at(verse(), 500, 40);
  bringIntoFrame(verse());
  expect(pane().scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 450 }));
  bringIntoFrame(verse(), { block: 'center' });
  expect(pane().scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 320 }));
  bringIntoFrame(verse(), { block: 'nearest' });
  expect(pane().scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 190 }));
  (pane().scrollTo as jest.Mock).mockClear();
  at(verse(), 100, 40);
  bringIntoFrame(verse(), { block: 'nearest' });
  expect(pane().scrollTo).not.toHaveBeenCalled();
});

it('never asks the browser, which would go on into the page beside', () => {
  const native = jest.fn();
  Element.prototype.scrollIntoView = native;
  const focused = jest.spyOn(HTMLElement.prototype, 'focus');
  keepScrollInFrame();
  at(verse(), 500, 40);
  verse().scrollIntoView({ block: 'start' });
  verse().focus();
  expect(native).not.toHaveBeenCalled();
  expect(focused).toHaveBeenCalledWith({ preventScroll: true });
  expect(pane().scrollTo).toHaveBeenCalledTimes(2);
});

it('leaves what is fixed to the frame’s window where it is', () => {
  pane().style.position = 'fixed';
  at(verse(), 2000, 40);
  bringIntoFrame(verse());
  expect(page).not.toHaveBeenCalled();
});
