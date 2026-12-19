import { atPoint, besideContact, visibleArea, type Box, type MenuSpot, type Size } from '../verseMenuPlacement';

const area = (width: number, height: number): Box => ({ left: 0, top: 0, right: width, bottom: height });
const grip = (left: number, top: number): Box => ({ left, top, right: left + 44, bottom: top + 28 });
const boxOf = (spot: MenuSpot, menu: Size): Box => ({ left: spot.menuLeft, top: spot.menuTop, right: spot.menuLeft + menu.width,
  bottom: spot.menuTop + Math.min(menu.height, spot.menuMaxHeight ?? menu.height) });
const meet = (one: Box, other: Box) => one.left < other.right && one.right > other.left && one.top < other.bottom && one.bottom > other.top;
const holds = (outer: Box, inner: Box) => inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;

describe('the menu of a verse held by a finger', () => {
  const menu = { width: 260, height: 300 };

  it('stands right of the contact, else left of it, at its height', () => {
    expect(besideContact({ x: 400, y: 200 }, menu, area(1200, 900))).toEqual({ menuLeft: 416, menuTop: 200 });
    expect(besideContact({ x: 1100, y: 200 }, menu, area(1200, 900))).toEqual({ menuLeft: 824, menuTop: 200 });
  });

  // BUG-20261218-chosen-menu-panel-covers-grip: a long verse held near the top of a narrow screen, its lower grip under the menu.
  it.each([
    ['a narrow screen, the lower grip under the contact', { x: 180, y: 120 }, area(368, 840), [grip(60, 40), grip(250, 330)]],
    ['a wide screen, a grip beside the contact', { x: 400, y: 200 }, area(1200, 900), [grip(430, 260)]],
    ['a wide screen, both grips beside the contact', { x: 600, y: 400 }, area(1200, 900), [grip(640, 300), grip(640, 520)]],
  ])('leaves the grips free and stays on the screen: %s', (_name, contact, screen, grips) => {
    const spot = besideContact(contact, menu, screen, grips), box = boxOf(spot, menu);
    expect(holds(screen, box)).toBe(true);
    for (const each of grips) expect(meet(box, each)).toBe(false);
    expect(meet(box, { left: contact.x - 1, right: contact.x + 1, top: contact.y - 1, bottom: contact.y + 1 })).toBe(false);
    expect(box.bottom - box.top).toBeGreaterThanOrEqual(144);
  });

  it('covers a grip rather than shrink to nothing where no room is left', () => {
    const screen = area(300, 260), spot = besideContact({ x: 150, y: 130 }, menu, screen, [grip(20, 20), grip(120, 60), grip(60, 200)]);
    expect(holds(screen, boxOf(spot, menu))).toBe(true);
  });
});

describe('the menu of a right button', () => {
  const menu = { width: 240, height: 260 };

  it('opens at the pointer, whole on the screen', () => {
    expect(atPoint({ x: 300, y: 200 }, menu, area(1200, 900))).toEqual({ menuLeft: 300, menuTop: 200 });
    expect(atPoint({ x: 1190, y: 890 }, menu, area(1200, 900))).toEqual({ menuLeft: 952, menuTop: 632 });
  });

  it('steps off a grip it would cover, to the nearest place', () => {
    const grips = [grip(420, 230)], spot = atPoint({ x: 400, y: 200 }, menu, area(900, 700), grips);
    expect(meet(boxOf(spot, menu), grips[0])).toBe(false);
    expect(Math.hypot(spot.menuLeft - 400, spot.menuTop - 200)).toBeLessThan(120);
  });
});

// BUG-20261218-held-menu-ignores-pinch-zoom: what a pinch leaves in sight, in the coordinates of the page.
describe('the part of the page in sight', () => {
  const view = (visualViewport: object | null) => visibleArea({ innerWidth: 1200, innerHeight: 900, visualViewport: visualViewport as VisualViewport });

  it('is the window until the page is pinched, a keyboard or not', () => {
    expect(view(null)).toEqual(area(1200, 900));
    expect(view({ scale: 1, offsetLeft: 0, offsetTop: 0, width: 1200, height: 500 })).toEqual(area(1200, 900));
  });

  it('is what a pinch has left, and the menu stands whole within it', () => {
    const seen = view({ scale: 2, offsetLeft: 500, offsetTop: 300, width: 600, height: 450 });
    expect(seen).toEqual({ left: 500, top: 300, right: 1100, bottom: 750 });
    const menu = { width: 260, height: 300 };
    expect(holds(seen, boxOf(besideContact({ x: 1050, y: 700 }, menu, seen), menu))).toBe(true);
    expect(holds(seen, boxOf(atPoint({ x: 1050, y: 700 }, menu, seen), menu))).toBe(true);
  });
});
