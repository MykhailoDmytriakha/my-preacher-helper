import {
  findPointSection,
  findSubPointParent,
  inOutlinePointOrder,
  movePoint,
  moveSubPoint,
  nestPointUnderPoint,
  nestPointUnderPointAt,
  outdentSubPoint,
  outlinePointGap,
  outlinePointNestingPlaces,
  outlinePointOrder,
  outlinePointPlaces,
  outlinePointText,
  outlineSubpointGap,
  outlineSubpointPlaces,
  outlineSubpointPromotionPlaces,
  placeNestedPoint,
  placeOutlineSubpoint,
  placePromotedSubpoint,
  projectOutlinePoint,
  projectOutlineSubpoint,
} from '@/utils/outlineDnd';

import type { SermonOutline } from '@/models/models';

const outline = (): SermonOutline => ({
  introduction: [
    { id: 'p1', text: 'Opening' },
    {
      id: 'p2',
      text: 'Census',
      subPoints: [
        { id: 's1', text: 'Census in the OT', position: 0 },
        { id: 's2', text: 'Census in the NT', position: 1 },
      ],
    },
    { id: 'p3', text: 'Why it mattered' },
  ],
  main: [{ id: 'p4', text: 'Citizenship' }],
  conclusion: [],
});

describe('outlineDnd', () => {
  it.each([false, true])('numbers matching sub-point labels in displayed order (full text: %s)', fullText => {
    const plan = outline();
    const children = [
      { id: 'last', text: 'Example', position: 2000 },
      { id: 'first', text: 'Example', position: 1000 },
    ];
    plan.introduction[1].subPoints = children;
    const labels = () => ['first', 'last'].map(id => outlinePointText(plan, id, { fullText }));

    expect(labels()).toEqual(['Example (1)', 'Example (2)']);
    plan.main[0].text = 'Example (1)';
    expect(labels()).toEqual(['Example (2)', 'Example (3)']);
    expect(children.map(child => child.id)).toEqual(['last', 'first']);
  });

  it('finds where a point and a sub-point live', () => {
    expect(findPointSection(outline(), 'p4')).toBe('main');
    expect(findPointSection(outline(), 'nope')).toBeNull();
    expect(findSubPointParent(outline(), 's2')?.point.id).toBe('p2');
    expect(findSubPointParent(outline(), 'p1')).toBeNull();
  });

  it('does not collapse two incoming points with the same ID into one while a move is pending', () => {
    const shown = outline();
    const incoming = { ...shown, conclusion: [{ id: 'p2', text: 'Another point with its own words' }] };
    expect(inOutlinePointOrder(incoming, outlinePointOrder(shown))).toBeUndefined();
  });

  describe('movePoint', () => {
    it('reorders inside one section', () => {
      const next = movePoint(outline(), 'p3', 'introduction', 0);
      expect(next.introduction?.map((p) => p.id)).toEqual(['p3', 'p1', 'p2']);
    });

    it('accounts for the gap left behind when moving down', () => {
      // Indices come from the list as the person sees it — with the dragged point
      // still in place. Moving p1 to slot 2 must land it between p2 and p3, not
      // after p3.
      const next = movePoint(outline(), 'p1', 'introduction', 2);
      expect(next.introduction?.map((p) => p.id)).toEqual(['p2', 'p1', 'p3']);
    });

    it('carries a point into another section with its sub-points', () => {
      const next = movePoint(outline(), 'p2', 'conclusion', 0);
      expect(next.introduction?.map((p) => p.id)).toEqual(['p1', 'p3']);
      expect(next.conclusion?.[0].id).toBe('p2');
      expect(next.conclusion?.[0].subPoints?.map((s) => s.id)).toEqual(['s1', 's2']);
    });

    it('leaves the outline alone when the point does not exist', () => {
      const before = outline();
      expect(movePoint(before, 'ghost', 'main', 0)).toBe(before);
    });
  });

  describe('a saved point placement', () => {
    it('applies the chosen gap while preserving independently edited words and children', () => {
      const opening = outline();
      const selected = movePoint(opening, 'p2', 'main', 1);
      const gap = outlinePointGap(selected, 'p2')!;
      expect(gap).toEqual({ section: 'main', previous: 'p4', next: null });
      const written = { ...opening.introduction[1], text: 'Later words' };
      const latest = { ...opening, introduction: [opening.introduction[0], written, opening.introduction[2]] };
      const next = projectOutlinePoint(latest, 'p2', gap)!;
      expect(next.introduction.map(point => point.id)).toEqual(['p1', 'p3']);
      expect(next.main).toEqual([latest.main[0], written]);
      expect(next.main[1]).toBe(written);
    });

    it('preserves an independent insertion inside the chosen gap', () => {
      const opening = outline();
      const selected = movePoint(opening, 'p3', 'introduction', 1);
      const gap = outlinePointGap(selected, 'p3')!;
      const inserted = { id: 'new', text: 'Independent point' };
      const latest = { ...opening, introduction: [opening.introduction[0], inserted, ...opening.introduction.slice(1)] };
      const projected = projectOutlinePoint(latest, 'p3', gap)!;
      expect(projected.introduction.map(point => point.id)).toEqual(['p1', 'new', 'p3', 'p2']);
      expect(projectOutlinePoint(projected, 'p3', gap)).toBe(projected);
    });

    it('does not revive a nested point or guess after a named anchor disappears', () => {
      const opening = outline();
      const nested = nestPointUnderPoint(opening, 'p2', 'p4');
      expect(projectOutlinePoint(nested, 'p2', { section: 'main', previous: 'p4', next: null })).toBeUndefined();
      expect(projectOutlinePoint(opening, 'p2', { section: 'main', previous: 'missing', next: null })).toBeUndefined();
    });
  });

  describe('nestPointUnderPoint', () => {
    it('turns a point into a sub-point of the target', () => {
      const next = nestPointUnderPoint(outline(), 'p3', 'p1');
      expect(next.introduction?.map((p) => p.id)).toEqual(['p1', 'p2']);
      expect(next.introduction?.[0].subPoints?.map((s) => s.text)).toEqual(['Why it mattered']);
    });

    it('brings the nested point\'s own children along, right after it', () => {
      // Two levels is the whole model, so the grandchildren cannot stay nested —
      // they land beside their parent instead of being dropped.
      const next = nestPointUnderPoint(outline(), 'p2', 'p1');
      expect(next.introduction?.map((p) => p.id)).toEqual(['p1', 'p3']);
      expect(next.introduction?.[0].subPoints?.map((s) => s.id)).toEqual(['p2', 's1', 's2']);
      expect(next.introduction?.[0].subPoints?.map((s) => s.position)).toEqual([0, 1, 2]);
    });

    it('nests across sections', () => {
      const next = nestPointUnderPoint(outline(), 'p4', 'p1');
      expect(next.main).toEqual([]);
      expect(next.introduction?.[0].subPoints?.map((s) => s.id)).toEqual(['p4']);
    });

    it('refuses to nest a point into itself', () => {
      const before = outline();
      expect(nestPointUnderPoint(before, 'p1', 'p1')).toBe(before);
    });
  });

  describe('nestPointUnderPointAt — the seam between sub-points is a real target', () => {
    it('lands the point exactly where the line promised', () => {
      // Dropping p3 into the gap BEFORE 's2' under p2: it goes between s1 and s2,
      // not at the end. The board used to draw this line and then do nothing.
      const next = nestPointUnderPointAt(outline(), 'p3', 'p2', 1);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['s1', 'p3', 's2']);
      expect(next.introduction?.map((p) => p.id)).toEqual(['p1', 'p2']);
    });

    it('accepts the first slot', () => {
      const next = nestPointUnderPointAt(outline(), 'p3', 'p2', 0);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['p3', 's1', 's2']);
    });

    it('clamps a slot past the end instead of losing the row', () => {
      const next = nestPointUnderPointAt(outline(), 'p3', 'p2', 99);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['s1', 's2', 'p3']);
      expect(next.introduction?.[1].subPoints?.map((s) => s.position)).toEqual([0, 1, 2]);
    });

    it('brings the point\'s own children with it, still in order', () => {
      const next = nestPointUnderPointAt(outline(), 'p2', 'p1', 0);
      expect(next.introduction?.[0].subPoints?.map((s) => s.id)).toEqual(['p2', 's1', 's2']);
    });
  });

  describe('outdentSubPoint', () => {
    it('promotes a sub-point to a point at the chosen slot', () => {
      const next = outdentSubPoint(outline(), 's1', 'introduction', 1);
      expect(next.introduction?.map((p) => p.id)).toEqual(['p1', 's1', 'p2', 'p3']);
      expect(next.introduction?.[2].subPoints?.map((s) => s.id)).toEqual(['s2']);
      expect(next.introduction?.[2].subPoints?.[0].position).toBe(0);
    });

    it('can promote into a different section', () => {
      const next = outdentSubPoint(outline(), 's2', 'conclusion', 0);
      expect(next.conclusion?.map((p) => p.id)).toEqual(['s2']);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['s1']);
    });

    it('leaves the outline alone for an unknown sub-point', () => {
      const before = outline();
      expect(outdentSubPoint(before, 'ghost', 'main', 0)).toBe(before);
    });
  });

  describe('moveSubPoint', () => {
    it('moves a sub-point under another point', () => {
      const next = moveSubPoint(outline(), 's1', 'p1', 0);
      expect(next.introduction?.[0].subPoints?.map((s) => s.id)).toEqual(['s1']);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['s2']);
    });

    it('reorders under the same parent, gap included', () => {
      const next = moveSubPoint(outline(), 's1', 'p2', 2);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['s2', 's1']);
      expect(next.introduction?.[1].subPoints?.map((s) => s.position)).toEqual([0, 1]);
    });

    it('moves a sub-point across sections', () => {
      const next = moveSubPoint(outline(), 's2', 'p4', 0);
      expect(next.main?.[0].subPoints?.map((s) => s.id)).toEqual(['s2']);
      expect(next.introduction?.[1].subPoints?.map((s) => s.id)).toEqual(['s1']);
    });
  });

  it('never mutates the outline it was given', () => {
    const before = outline();
    const snapshot = JSON.stringify(before);
    movePoint(before, 'p1', 'main', 0);
    nestPointUnderPoint(before, 'p3', 'p1');
    outdentSubPoint(before, 's1', 'main', 0);
    moveSubPoint(before, 's1', 'p1', 0);
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe('outlinePointPlaces', () => {
  const plan: SermonOutline = {
    introduction: [{ id: 'welcome', text: 'Welcome' }],
    main: [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }],
    conclusion: [],
  };

  it('lists every gap of every section with the point left out, and marks the one it stands in', () => {
    const places = outlinePointPlaces(plan, 'grace');
    expect(places.map(place => [place.gap.section, place.gap.previous, place.gap.next, place.after?.text ?? null, place.current])).toEqual([
      ['introduction', null, 'welcome', null, false],
      ['introduction', 'welcome', null, 'Welcome', false],
      ['main', null, 'faith', null, true],
      ['main', 'faith', null, 'Faith', false],
      ['conclusion', null, null, null, false],
    ]);
  });

  it('names places that projectOutlinePoint takes the point to, and leaves the plan alone at the current one', () => {
    for (const pointId of ['welcome', 'grace', 'faith']) for (const place of outlinePointPlaces(plan, pointId)) {
      const moved = projectOutlinePoint(plan, pointId, place.gap);
      expect(moved).toBeDefined();
      if (place.current) expect(moved).toBe(plan);
      else expect(outlinePointGap(moved!, pointId)).toEqual(place.gap);
    }
  });

  it('has nothing to offer for a point the plan does not hold', () => {
    expect(outlinePointPlaces(plan, 'gone')).toEqual([]);
  });
});

// «Переместить…» for a sub-point on the structure page: where it may go, and how the page puts it there.
describe('outlineSubpointPlaces and placeOutlineSubpoint', () => {
  const sub = (id: string, position: number, extra: object = {}) => ({ id, text: id.toUpperCase(), position, ...extra });
  const plan: SermonOutline = {
    introduction: [{ id: 'welcome', text: 'Welcome' }],
    main: [
      { id: 'grace', text: 'Grace', subPoints: [sub('a', 1000), sub('b', 2000, { note: 'A reminder' }), sub('c', 3000)] },
      { id: 'faith', text: 'Faith', subPoints: [sub('x', 1000), sub('y', 4000)] },
    ],
    conclusion: [],
  };
  const positions = (outline: SermonOutline, pointId: string) => [...outline.introduction, ...outline.main, ...outline.conclusion]
    .find(point => point.id === pointId)!.subPoints?.map(item => [item.id, item.position]);

  it('lists, point by point, every gap among that point\'s other sub-points and marks the one it stands in', () => {
    const points = outlineSubpointPlaces(plan, 'b');
    expect(points.map(entry => [entry.section, entry.point.id, entry.places.map(place => [place.gap.previous, place.gap.next, place.current])])).toEqual([
      ['introduction', 'welcome', [[null, null, false]]],
      ['main', 'grace', [[null, 'a', false], ['a', 'c', true], ['c', null, false]]],
      ['main', 'faith', [[null, 'x', false], ['x', 'y', false], ['y', null, false]]],
    ]);
    expect(points[1].places[1].after).toEqual({ id: 'a', text: 'A' });
    expect(outlineSubpointPlaces(plan, 'grace')).toEqual([]);
    expect(outlineSubpointPlaces(plan, 'gone')).toEqual([]);
  });

  it('shares the order on screen between the menu, the hand and signed placement replay', () => {
    const [source, target] = plan.main;
    const shuffled = { ...plan, main: [
      { ...source, subPoints: [...source.subPoints!].reverse() },
      { ...target, subPoints: [...target.subPoints!].reverse() },
    ] };
    expect(outlineSubpointGap(shuffled, 'b')).toEqual(outlineSubpointGap(plan, 'b'));
    expect(outlineSubpointPlaces(shuffled, 'b').map(p => p.places)).toEqual(outlineSubpointPlaces(plan, 'b').map(p => p.places));
    const gap = { parentId: 'faith', previous: null, next: 'x' };
    const placed = placeOutlineSubpoint(shuffled, 'b', gap)!;
    expect(positions(placed, 'faith')).toEqual([['b', 500], ['x', 1000], ['y', 4000]]);
    expect(positions(placed, 'grace')).toEqual([['a', 1000], ['c', 3000]]);
    expect(projectOutlineSubpoint(shuffled, 'b', outlineSubpointGap(plan, 'b')!)).toBe(shuffled);
    expect(projectOutlineSubpoint(placed, 'b', gap)).toBe(placed);
  });

  it('names places the sub-point is really taken to, under any point of any section', () => {
    for (const entry of outlineSubpointPlaces(plan, 'b')) for (const place of entry.places) {
      const moved = placeOutlineSubpoint(plan, 'b', place.gap);
      expect(moved).toBeDefined();
      if (place.current) expect(moved).toBe(plan);
      else expect(outlineSubpointGap(moved!, 'b')).toEqual(place.gap);
    }
  });

  it('keeps the positions of every other sub-point and puts the moved one between its new neighbours', () => {
    const moved = placeOutlineSubpoint(plan, 'b', { parentId: 'faith', previous: 'x', next: 'y' })!;
    expect(positions(moved, 'grace')).toEqual([['a', 1000], ['c', 3000]]);
    expect(positions(moved, 'faith')).toEqual([['x', 1000], ['b', 2500], ['y', 4000]]);
    // The sub-point travels whole: its reminder goes with it.
    expect(moved.main[1].subPoints![1]).toMatchObject({ id: 'b', note: 'A reminder' });
    // The board of the plan editor numbers both points anew from zero; the page does not.
    expect(positions(projectOutlineSubpoint(plan, 'b', { parentId: 'faith', previous: 'x', next: 'y' })!, 'faith')).toEqual([['x', 0], ['b', 1], ['y', 2]]);
  });

  it('gives a place at either end, in an empty point, and within its own point', () => {
    expect(positions(placeOutlineSubpoint(plan, 'b', { parentId: 'faith', previous: 'y', next: null })!, 'faith')).toEqual([['x', 1000], ['y', 4000], ['b', 5000]]);
    expect(positions(placeOutlineSubpoint(plan, 'b', { parentId: 'faith', previous: null, next: 'x' })!, 'faith')).toEqual([['b', 500], ['x', 1000], ['y', 4000]]);
    expect(positions(placeOutlineSubpoint(plan, 'b', { parentId: 'welcome', previous: null, next: null })!, 'welcome')).toEqual([['b', 1000]]);
    expect(positions(placeOutlineSubpoint(plan, 'c', { parentId: 'grace', previous: null, next: 'a' })!, 'grace')).toEqual([['c', 500], ['a', 1000], ['b', 2000]]);
  });

  it('leaves only an exhausted gap unavailable, keeping its neighbours at their original heights', () => {
    const right = 1000 + 2 ** -43;
    const tight = { ...plan, main: [plan.main[0], { id: 'faith', text: 'Faith', subPoints: [sub('y', right), sub('x', 1000)] }] };
    const places = outlineSubpointPlaces(tight, 'b').find(entry => entry.point.id === 'faith')!.places;
    expect(places.map(place => place.gap.previous)).toEqual([null, 'y']);
    expect(placeOutlineSubpoint(tight, 'b', { parentId: 'faith', previous: 'x', next: 'y' })).toBeUndefined();
    const moved = placeOutlineSubpoint(tight, 'b', { parentId: 'faith', previous: 'y', next: null })!;
    expect(positions(moved, 'faith')?.slice(0, 2)).toEqual([['x', 1000], ['y', right]]);
  });

  it('spaces the list anew only when the positions it finds do not rise along it', () => {
    const tangled: SermonOutline = { ...plan, main: [plan.main[0], { id: 'faith', text: 'Faith', subPoints: [sub('x', 5), sub('y', 5)] }] };
    expect(positions(placeOutlineSubpoint(tangled, 'b', { parentId: 'faith', previous: 'x', next: 'y' })!, 'faith')).toEqual([['x', 1000], ['b', 2000], ['y', 3000]]);
  });

  it('gives it the position asked for when that lies between the neighbours — the way back keeps its height', () => {
    // «b» stood at 2000; a thought of the point at 1600 lies above it. Between «a» and «c» the middle is also 2000,
    // so take a height that the middle would miss.
    const tall: SermonOutline = { ...plan, main: [{ ...plan.main[0], subPoints: [sub('a', 1000), sub('b', 2750), sub('c', 4000)] }, plan.main[1]] };
    const away = placeOutlineSubpoint(tall, 'b', { parentId: 'faith', previous: null, next: 'x' })!;
    const home = { parentId: 'grace', previous: 'a', next: 'c' };
    expect(positions(placeOutlineSubpoint(away, 'b', home, 2750)!, 'grace')).toEqual([['a', 1000], ['b', 2750], ['c', 4000]]);
    expect(positions(placeOutlineSubpoint(away, 'b', home)!, 'grace')).toEqual([['a', 1000], ['b', 2500], ['c', 4000]]);
    // A position that no longer lies between the neighbours is not forced.
    expect(positions(placeOutlineSubpoint(away, 'b', home, 9000)!, 'grace')).toEqual([['a', 1000], ['b', 2500], ['c', 4000]]);
  });

  it('leaves the gesture unresolved when the place is gone', () => {
    expect(placeOutlineSubpoint(plan, 'b', { parentId: 'faith', previous: 'gone', next: null })).toBeUndefined();
    expect(placeOutlineSubpoint(plan, 'gone', { parentId: 'faith', previous: null, next: 'x' })).toBeUndefined();
  });
});

describe('changing the level of an outline node', () => {
  const sub = (id: string, position: number) => ({ id, text: id, position });
  const hook = { ...sub('hook', 1000), note: 'Remember the example' };
  const question = sub('question', 3000);
  const left = sub('left', 1000);
  const right = sub('right', 4000);
  const welcome = { id: 'welcome', text: 'Welcome', note: 'Remember the opening', isReviewed: true, subPoints: [hook, question] };
  const faith = { id: 'faith', text: 'Faith', subPoints: [left, right] };
  const grace = { id: 'grace', text: 'Grace' };
  const plan: SermonOutline = { introduction: [welcome], main: [faith, grace], conclusion: [] };

  it('offers every point gap, even in an empty section, to a sub-point', () => {
    const places = outlineSubpointPromotionPlaces(plan, 'hook');
    expect(places.map(({ gap }) => [gap.section, gap.previous, gap.next])).toEqual([
      ['introduction', null, 'welcome'], ['introduction', 'welcome', null],
      ['main', null, 'faith'], ['main', 'faith', 'grace'], ['main', 'grace', null],
      ['conclusion', null, null],
    ]);
    for (const { gap } of places) expect(outlinePointGap(placePromotedSubpoint(plan, 'hook', gap)!, 'hook')).toEqual(gap);
    expect(outlineSubpointPromotionPlaces(plan, 'welcome')).toEqual([]);
  });

  it('promotes at the chosen gap of another section, with the note and without moving the remaining sub-point', () => {
    const after = placePromotedSubpoint(plan, 'hook', { section: 'main', previous: 'faith', next: 'grace' });
    expect(after).toEqual({
      introduction: [{ ...welcome, subPoints: [question] }],
      main: [faith, { id: 'hook', text: 'hook', note: hook.note }, grace],
      conclusion: [],
    });
  });

  it('offers every sub-point gap under other points, including points without sub-points', () => {
    const places = outlinePointNestingPlaces(plan, 'welcome');
    expect(places.map(({ point, places }) => [point.id, places.map(({ gap }) => [gap.previous, gap.next])])).toEqual([
      ['faith', [[null, 'left'], ['left', 'right'], ['right', null]]], ['grace', [[null, null]]],
    ]);
    expect(outlinePointNestingPlaces(plan, 'hook')).toEqual([]);
  });

  it('nests a point followed by its children, preserving note and sibling positions and dropping review status', () => {
    const nested = placeNestedPoint(plan, 'welcome', { parentId: 'faith', previous: 'left', next: 'right' });
    expect(nested).toEqual({ introduction: [], main: [{ ...faith, subPoints: [
      left, { id: 'welcome', text: 'Welcome', note: welcome.note, position: 1750 },
      { ...hook, position: 2500 }, { ...question, position: 3250 }, right,
    ] }, grace], conclusion: [] });
    expect(placeNestedPoint(plan, 'welcome', { parentId: 'grace', previous: null, next: null })?.main[1].subPoints?.map(item => item.position))
      .toEqual([1000, 2000, 3000]);
  });

  it('nests the visible block between the visible neighbours even when both arrays were stored backwards', () => {
    const shuffled = { ...plan, introduction: [{ ...welcome, subPoints: [question, hook] }],
      main: [{ ...faith, subPoints: [right, left] }, grace] };
    const gap = { parentId: 'faith', previous: 'left', next: 'right' };
    expect(placeNestedPoint(shuffled, 'welcome', gap)).toEqual(placeNestedPoint(plan, 'welcome', gap));
  });

  it('leaves impossible places unresolved, including a gap with no room for the arrivals', () => {
    expect(placePromotedSubpoint(plan, 'hook', { section: 'main', previous: 'gone', next: 'grace' })).toBeUndefined();
    expect(placePromotedSubpoint(plan, 'gone', { section: 'main', previous: 'faith', next: 'grace' })).toBeUndefined();
    expect(placeNestedPoint(plan, 'welcome', { parentId: 'gone', previous: null, next: null })).toBeUndefined();
    expect(placeNestedPoint(plan, 'welcome', { parentId: 'welcome', previous: null, next: 'hook' })).toBeUndefined();
    expect(placeNestedPoint(plan, 'welcome', { parentId: 'faith', previous: 'right', next: 'left' })).toBeUndefined();
    const tied = { ...plan, main: [{ ...faith, subPoints: [left, { ...right, position: left.position }] }, grace] };
    expect(placeNestedPoint(tied, 'welcome', { parentId: 'faith', previous: 'left', next: 'right' })).toBeUndefined();
    expect(outlinePointNestingPlaces(tied, 'welcome')[0].places.map(({ gap }) => gap)).toEqual([
      { parentId: 'faith', previous: null, next: 'left' }, { parentId: 'faith', previous: 'right', next: null },
    ]);
  });
});
