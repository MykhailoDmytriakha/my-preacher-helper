import { endMotion, holdSeen, movesApart, openInPlace, seenIn, type Box } from '@/components/bible/search/openInPlace';

/** The rows of a list from the top down, each of its height, the first at `from`. */
const laid = (from: number, rows: readonly (readonly [string, number])[]) => {
  let top = from;
  return rows.map(([row, height]) => {
    const box: Box = { top, bottom: top + height };
    top += height;
    return [row, box] as const;
  });
};
const listOf = (rows: readonly (readonly [string, Box])[]): Box => ({ top: rows[0][1].top, bottom: rows[rows.length - 1][1].bottom });
const VIEW: Box = { top: 0, bottom: 800 };
/** Where a row stands on the screen at a moment of the way (0…1), and how much of it is covered. */
const standsAt = (box: Box, move: { by: { from: number; to: number }; hides?: { at: number; px: number }[] } | undefined, at: number) => {
  const y = box.top + (move ? move.by.from + (move.by.to - move.by.from) * at : 0);
  const points = move?.hides ?? [];
  const next = points.findIndex((point) => point.at >= at);
  const [a, b] = [points[Math.max(0, next - 1)], points[next]];
  const hidden = !b ? 0 : a === b || a.at === b.at ? b.px : a.px + (b.px - a.px) * ((at - a.at) / (b.at - a.at));
  return { top: y, bottom: y + (box.bottom - box.top) - hidden };
};

describe('a list opened in its place', () => {
  const folded = laid(100, [['a', 50], ['b', 50], ['button', 50], ['below', 50]]);
  const open = laid(100, [['a', 50], ['b', 50], ['new1', 50], ['new2', 70], ['button', 50], ['below', 50]]);
  const boxes = new Map(open);

  it('the rows above stand, those below go down, and the new ones come out exactly as the button goes away from them', () => {
    const { rows } = movesApart({ open, closed: new Map(folded), openList: listOf(open), closedList: listOf(folded), view: VIEW, folds: false });
    expect(rows.has('a')).toBe(false);
    expect(rows.has('b')).toBe(false);
    [0, 0.1, 0.4, 0.5, 0.8, 1].forEach((at) => {
      const button = standsAt(boxes.get('button')!, rows.get('button'), at);
      expect(button.top).toBeCloseTo(200 + 120 * at);
      expect(standsAt(boxes.get('below')!, rows.get('below'), at).top).toBeCloseTo(button.top + 50);
      // Nothing lies over the button, and no hole is left above it.
      const first = standsAt(boxes.get('new1')!, rows.get('new1'), at);
      const second = standsAt(boxes.get('new2')!, rows.get('new2'), at);
      expect(first.top).toBe(200);
      expect(Math.max(first.bottom, second.bottom > second.top ? second.bottom : 0)).toBeCloseTo(button.top);
    });
  });

  it('goes back the same way when it is folded', () => {
    const { rows, end } = movesApart({ open, closed: new Map(folded), openList: listOf(open), closedList: listOf(folded), view: VIEW, folds: true });
    const from = new Map(folded);
    [0, 0.3, 0.7, 1].forEach((at) => {
      const button = standsAt(from.get('button')!, rows.get('button'), at);
      expect(button.top).toBeCloseTo(320 - 120 * at);
      const first = standsAt(boxes.get('new1')!, rows.get('new1'), at);
      const second = standsAt(boxes.get('new2')!, rows.get('new2'), at);
      expect(Math.max(first.bottom, second.bottom > second.top ? second.bottom : 0)).toBeCloseTo(button.top);
    });
    // The card gives its room up with the last row.
    expect(end).toEqual({ from: 120, to: 0 });
  });

  it('a long list moves no farther than the screen, whatever its length', () => {
    const long = laid(100, [['a', 50], ['b', 50], ...Array.from({ length: 100 }, (_, at) => [`new${at}`, 70] as const), ['button', 50], ['below', 50]]);
    const { rows } = movesApart({ open: long, closed: new Map(folded), openList: listOf(long), closedList: listOf(folded), view: VIEW, folds: false });
    const { by } = rows.get('button')!;
    expect(by.to - by.from).toBe(VIEW.bottom - 200);
    // Rows no one sees are not moved at all.
    expect([...rows.keys()].filter((row) => row.startsWith('new'))).toHaveLength(Math.ceil((VIEW.bottom - 200) / 70));

    // Folded with its end in sight: the button stands, and the first verses come down to it from the top of the screen.
    const end = laid(-6600, long.map(([row, box]) => [row, box.bottom - box.top] as const));
    const button = new Map(end).get('button')!;
    const back = laid(button.top - 100, folded.map(([row, box]) => [row, box.bottom - box.top] as const));
    const { rows: ways } = movesApart({ open: end, closed: new Map(back), openList: listOf(end), closedList: listOf(back), view: VIEW, folds: true });
    expect(ways.has('button')).toBe(false);
    expect(standsAt(new Map(back).get('b')!, ways.get('b'), 0).bottom).toBeCloseTo(VIEW.top);
    expect(standsAt(new Map(back).get('b')!, ways.get('b'), 1).bottom).toBeCloseTo(button.top);
  });

  it('opens in several places at once: every part goes down by what opened above it', () => {
    const parts = laid(100, [['head1', 30], ['a', 50], ['head2', 30], ['b', 50], ['button', 50]]);
    const whole = laid(100, [['head1', 30], ['a', 50], ['a2', 50], ['head2', 30], ['b', 50], ['b2', 40], ['button', 50]]);
    const { rows } = movesApart({ open: whole, closed: new Map(parts), openList: listOf(whole), closedList: listOf(parts), view: VIEW, folds: false });
    const at = (row: string, moment: number) => standsAt(new Map(whole).get(row)!, rows.get(row), moment).top;
    expect(rows.has('a')).toBe(false);
    [0, 0.5, 1].forEach((moment) => {
      expect(at('head2', moment)).toBeCloseTo(180 + 50 * moment);
      expect(at('b2', moment)).toBeCloseTo(at('b', moment) + 50);
      expect(at('button', moment)).toBeCloseTo(260 + 90 * moment);
    });
  });
});

describe('on the page', () => {
  const ROW = 50;
  let pane: HTMLElement;
  let list: HTMLElement;
  let ul: HTMLElement;
  const rowsNow = () => [...ul.children].map((row) => row.textContent);
  const fill = (names: readonly string[]) => {
    const known = new Map([...ul.children].map((row) => [row.textContent, row]));
    ul.replaceChildren(...names.map((name) => {
      const row = known.get(name) ?? Object.assign(document.createElement('li'), { textContent: name });
      row.setAttribute('role', 'option');
      return row;
    }));
  };
  const topOf = (name: string) => [...ul.children].find((row) => row.textContent === name)!.getBoundingClientRect().top;
  const ten = Array.from({ length: 10 }, (_, at) => `v${at}`);

  beforeEach(() => {
    document.body.innerHTML = '<div style="overflow-y: auto"><div><ul></ul></div></div>';
    pane = document.body.firstElementChild as HTMLElement;
    list = pane.firstElementChild as HTMLElement;
    ul = list.firstElementChild as HTMLElement;
    // jsdom lays nothing out: every row is fifty high, the pane shows six of them and scrolls no farther than its end.
    let scrolled = 0;
    const most = () => Math.max(0, ul.children.length * ROW - 6 * ROW);
    Object.defineProperty(pane, 'scrollTop', { configurable: true, get: () => Math.min(scrolled, most()), set: (to: number) => { scrolled = Math.min(Math.max(0, to), most()); } });
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
      const [top, height] = this === pane ? [0, 6 * ROW] : this.tagName === 'LI' ? [[...ul.children].indexOf(this) * ROW - pane.scrollTop, ROW] : [-pane.scrollTop, ul.children.length * ROW];
      return { top, bottom: top + height, height } as DOMRect;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('what opened above and below, the first row in sight stands', () => {
    fill([...ten, 'button']);
    pane.scrollTop = 250;
    openInPlace(list, () => fill(['new0', 'new1', ...ten, 'new2', 'button']));
    expect(topOf('v5')).toBe(0);
    expect(rowsNow()).toHaveLength(14);
  });

  it('folded, the row pressed stands', () => {
    fill([...ten, 'button', ...ten.map((name) => `after ${name}`)]);
    pane.scrollTop = 400;
    const pressed = [...ul.children].find((row) => row.textContent === 'button')!;
    openInPlace(list, () => fill([...ten.slice(0, 5), 'button', ...ten.map((name) => `after ${name}`)]), { pressed });
    expect(topOf('button')).toBe(100);
  });

  it('opened wholly out of sight, it glides to the nearest of the new rows', () => {
    const scrollTo = jest.fn();
    pane.scrollTo = scrollTo;
    fill([...ten, 'button']);
    pane.scrollTop = 250;
    openInPlace(list, () => fill(['v0', 'far', 'v1', 'near1', 'near2', ...ten.slice(2), 'button']));
    // The first of those two stands fourth: a quarter of the screen is left over it.
    expect(scrollTo).toHaveBeenCalledWith({ top: 3 * ROW - 75, behavior: 'smooth' });
  });

  it('opened out of sight in a long run, it goes to the end he is near, half a screen of it, and the arrows with it', () => {
    const [scrollTo, goesOn] = [jest.fn(), jest.fn()];
    pane.scrollTo = scrollTo;
    fill([...ten, 'button']);
    pane.scrollTop = 250;
    openInPlace(list, () => fill(['v0', ...ten.map((name) => `run ${name}`), ...ten.slice(1), 'button']), { goesOn });
    // The run stands from the second row to the eleventh; its last is the nearest, and three before it make half of the six in sight.
    expect(scrollTo).toHaveBeenCalledWith({ top: 7 * ROW - 75, behavior: 'smooth' });
    expect(goesOn.mock.calls.map(([verse]) => verse.textContent)).toEqual(['run v6']);
  });

  it('opened past the bottom edge, it glides there too, and not when enough of it is seen', () => {
    const scrollTo = jest.fn();
    pane.scrollTo = scrollTo;
    fill([...ten, 'button']);
    pane.scrollTop = 250;
    // Six rows are in sight, «button» the last of them: opened in its place, the first new row is all there is to see.
    openInPlace(list, () => fill([...ten, 'new0', 'new1', 'new2', 'button']));
    expect(scrollTo).toHaveBeenCalledWith({ top: 10 * ROW - 150, behavior: 'smooth' });
    scrollTo.mockClear();
    fill([...ten, 'button', ...ten.map((name) => `after ${name}`)]);
    pane.scrollTop = 400;
    openInPlace(list, () => fill([...ten, 'new0', 'new1', 'button', ...ten.map((name) => `after ${name}`)]));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(topOf('new0')).toBe(100);
  });

  describe('while it moves', () => {
    const cancel = jest.fn();
    beforeEach(() => {
      cancel.mockClear();
      Element.prototype.animate = jest.fn(() => ({ finished: new Promise(() => undefined), cancel })) as unknown as Element['animate'];
    });
    afterEach(() => { delete (Element.prototype as Partial<Element>).animate; });
    const after = ten.map((name) => `after ${name}`);
    const layer = () => list.querySelector('[data-put-away]');
    const button = () => [...ul.children].find((row) => row.textContent === 'button')!;

    // Codex review, 2026-12-28: the button was looked for where the motion was to take it, screens below the finger.
    it('pressed again in the middle, it goes back to where it stood', () => {
      fill([...ten, 'button', ...after]);
      pane.scrollTop = 400;
      openInPlace(list, () => fill([...ten, ...after.map((name) => `new ${name}`), 'button', ...after]), { pressed: button() });
      expect(pane.scrollTop).toBe(400);
      openInPlace(list, () => fill([...ten, 'button', ...after]), { pressed: button() });
      expect(pane.scrollTop).toBe(400);
      expect(topOf('button')).toBe(100);
    });

    it('another part folded in the middle: the button pressed stands under the finger', () => {
      fill([...ten, 'button', 'x0', 'x1', 'x2', 'other', ...after]);
      pane.scrollTop = 400;
      openInPlace(list, () => fill([...ten, 'new0', 'button', 'x0', 'x1', 'x2', 'other', ...after]), { pressed: button() });
      const other = [...ul.children].find((row) => row.textContent === 'other')!;
      const at = topOf('other');
      openInPlace(list, () => fill([...ten, 'new0', 'button', 'other', ...after]), { pressed: other });
      expect(topOf('other')).toBe(at);
    });

    it('what is folded is only a picture no key can reach, and a finger that scrolls ends it', () => {
      fill([...ten, 'button', ...after]);
      pane.scrollTop = 400;
      openInPlace(list, () => fill([...ten.slice(0, 5), 'button', ...after]), { pressed: button() });
      expect(layer()).toHaveAttribute('inert');
      expect(layer()!.children).toHaveLength(2);
      // The browser's own scroll, by which it keeps the place, is no finger.
      pane.dispatchEvent(new Event('scroll'));
      expect(layer()).not.toBeNull();
      window.dispatchEvent(new Event('touchmove'));
      expect(layer()).toBeNull();
      expect(cancel).toHaveBeenCalled();
    });

    // Measured in WebKit, 2026-12-28: a verse that came in the middle broke the motion off, and the rows went the last 374 px at once.
    it('a verse more comes meanwhile: the motion goes on, and the rows that stand are held', () => {
      fill([...ten, 'button', ...after]);
      pane.scrollTop = 400;
      openInPlace(list, () => fill([...ten, 'new0', 'new1', 'button', ...after]), { pressed: button() });
      const seen = seenIn(list);
      fill(['more', ...ten, 'new0', 'new1', 'button', ...after]);
      holdSeen(list, seen);
      expect(cancel).not.toHaveBeenCalled();
      expect(topOf('v8')).toBe(0);
    });

    it('other results come meanwhile: nothing of the old ones lies over them', () => {
      fill([...ten, 'button', ...after]);
      pane.scrollTop = 400;
      openInPlace(list, () => fill([...ten.slice(0, 5), 'button', ...after]), { pressed: button() });
      fill(['another', 'line']);
      holdSeen(list, null);
      expect(layer()).toBeNull();
      // Another circle of the same search has many of the same rows: it says so itself.
      fill([...ten, 'button', ...after]);
      openInPlace(list, () => fill([...ten.slice(0, 5), 'button', ...after]), { pressed: button() });
      expect(layer()).not.toBeNull();
      endMotion(list);
      expect(layer()).toBeNull();
    });
  });

  it('a row under the bar that stands over the list is not in sight, and a window over the page is no bar', () => {
    const bar = document.body.appendChild(document.createElement('header'));
    const covers = (height: number) => {
      const rects = jest.mocked(Element.prototype.getBoundingClientRect).getMockImplementation()!;
      jest.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function rect(this: Element) { return this === bar ? { top: 0, bottom: height } as DOMRect : rects.call(this); });
      document.elementFromPoint = () => bar;
    };
    fill([...ten, 'button']);
    pane.scrollTop = 120;
    covers(40);
    // «v2» stands from −20 to 30, under the bar: «v3» is the first one read.
    expect(seenIn(list)!.rows[0][0].textContent).toBe('v3');
    covers(300);
    expect(seenIn(list)!.rows[0][0].textContent).toBe('v2');
    delete (document as Partial<Document>).elementFromPoint;
  });

  it('the arrows are told the first new verse on the screen', () => {
    const goesOn = jest.fn();
    fill([...ten, 'button', ...ten.map((name) => `after ${name}`)]);
    pane.scrollTop = 250;
    openInPlace(list, () => fill(['v0', 'far', ...ten.slice(1, 7), 'near', 'near too', ...ten.slice(7), 'button', ...ten.map((name) => `after ${name}`)]), { goesOn });
    expect(goesOn.mock.calls.map(([verse]) => verse.textContent)).toEqual(['near']);
  });

  it('changed by itself, the first verse in sight is held where the browser does not hold it', () => {
    fill([...ten, 'button']);
    pane.scrollTop = 120;
    const seen = seenIn(list)!;
    fill(['read', 'read too', ...ten.filter((name) => name !== 'v2'), 'button']);
    holdSeen(list, seen);
    // «v2», the first in sight, is gone: the next one stands where it stood.
    expect(topOf('v3')).toBe(30);
    pane.scrollTop = 0;
    expect(seenIn(list)).toBeNull();
  });
});
