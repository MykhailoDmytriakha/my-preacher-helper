import { countOutlinePoints, outlineCleared, outlineWithTemplate, planReplacementCost, pointsThatStay, templateFromOutline } from '@/utils/outlineTemplates';

import type { Sermon, SermonOutline } from '@/models/models';

// A plan template on a sermon, and a sermon's plan as a template: the rule both the structure page and the old
// plan editor ask (BUG-20261206-plan-editor-moves-locked-point: «Заменить» and «Очистить» used to take locked points too).
const template: SermonOutline = {
  introduction: [{ id: 't-hook', text: 'Hook', note: 'never carried' }],
  main: [{ id: 't-text', text: 'Text', isReviewed: true, subPoints: [
    { id: 't-context', text: 'Context', position: 7, note: 'never carried' }, { id: 't-meaning', text: 'Meaning', position: 9 }] }],
  conclusion: [{ id: 't-call', text: 'Call' }],
};
const outline: SermonOutline = {
  introduction: [{ id: 'welcome', text: 'Welcome' }],
  main: [{ id: 'law', text: 'Law', note: 'A reminder', subPoints: [{ id: 'given', text: 'Given', position: 3, note: 'Another' }] }, { id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }],
  conclusion: [],
};
const thought = (id: string, outlinePointId: string | null, isLocked = false) => ({ id, text: id, tags: [], date: '2026-12-07', ...(outlinePointId && { outlinePointId }), isLocked });
const texts = (plan: SermonOutline) => [plan.introduction, plan.main, plan.conclusion].map(points => points.map(point => point.text));
const ids = (plan: SermonOutline) => [plan.introduction, plan.main, plan.conclusion].flatMap(points => points.flatMap(point => [point.id, ...(point.subPoints ?? []).map(sub => sub.id)]));

describe('a template applied to a sermon', () => {
  it('gives every point and sub-point a fresh id, spaces the sub-points and carries no reminder', () => {
    const applied = outlineWithTemplate(undefined, template, 'append', new Set());

    expect(texts(applied)).toEqual([['Hook'], ['Text'], ['Call']]);
    const fresh = ids(applied);
    expect(new Set(fresh).size).toBe(5);
    expect(fresh.some(id => id.startsWith('t-'))).toBe(false);
    expect(applied.main[0]).toMatchObject({ isReviewed: true, subPoints: [{ text: 'Context', position: 1000 }, { text: 'Meaning', position: 2000 }] });
    expect(JSON.stringify(applied)).not.toContain('never carried');
    // Applied twice, it is two sets: nothing collides.
    expect(new Set([...fresh, ...ids(outlineWithTemplate(undefined, template, 'append', new Set()))]).size).toBe(10);
  });

  it('keeps the sub-points in the order they are shown — by position — whatever order the template stores them in', () => {
    const stored = { introduction: [], conclusion: [], main: [{ id: 't', text: 'Text', subPoints: [
      { id: 'second', text: 'Second', position: 3000 }, { id: 'first', text: 'First', position: 1000 }] }] } as SermonOutline;
    expect(outlineWithTemplate(undefined, stored, 'append', new Set()).main[0].subPoints)
      .toEqual([expect.objectContaining({ text: 'First', position: 1000 }), expect.objectContaining({ text: 'Second', position: 2000 })]);
  });

  it('is added after what each section holds', () => {
    const applied = outlineWithTemplate(outline, template, 'append', new Set());
    expect(texts(applied)).toEqual([['Welcome', 'Hook'], ['Law', 'Grace', 'Faith', 'Text'], ['Call']]);
    expect(applied.main.slice(0, 3)).toEqual(outline.main);
  });

  it('replaces every point that does not stay: the ones that stay come first, in their order', () => {
    const applied = outlineWithTemplate(outline, template, 'replace', new Set(['faith', 'law']));
    expect(texts(applied)).toEqual([['Hook'], ['Law', 'Faith', 'Text'], ['Call']]);
    expect(applied.main.slice(0, 2)).toEqual([outline.main[0], outline.main[2]]);
    expect(texts(outlineWithTemplate(outline, template, 'replace', new Set()))).toEqual([['Hook'], ['Text'], ['Call']]);
  });

  it('reads a template that lacks a section as an empty one', () => {
    expect(texts(outlineWithTemplate(outline, { main: [{ id: 't', text: 'Only' }] } as unknown as SermonOutline, 'replace', new Set())))
      .toEqual([[], ['Only'], []]);
    expect(texts(outlineWithTemplate(outline, null, 'append', new Set()))).toEqual(texts(outline));
  });
});

describe('the plan cleared', () => {
  it('keeps only the locked points', () => {
    expect(outlineCleared(outline, new Set())).toEqual({ introduction: [], main: [], conclusion: [] });
    expect(outlineCleared(outline, new Set(['grace']))).toEqual({ introduction: [], main: [outline.main[1]], conclusion: [] });
    expect(outlineCleared(undefined, new Set())).toEqual({ introduction: [], main: [], conclusion: [] });
  });
});

describe('a sermon\'s plan saved as a template', () => {
  it('takes the titles of points and sub-points and leaves the reminders with the sermon', () => {
    const saved = templateFromOutline(outline);
    expect(saved.main[0]).toEqual({ id: 'law', text: 'Law', subPoints: [{ id: 'given', text: 'Given', position: 3 }] });
    expect(JSON.stringify(saved)).not.toContain('reminder');
    expect(JSON.stringify(saved)).not.toContain('Another');
    expect(templateFromOutline(undefined)).toEqual({ introduction: [], main: [], conclusion: [] });
  });
});

describe('what replacing or clearing takes from the plan', () => {
  const thoughts = [thought('w1', 'welcome'), thought('l1', 'law', true), thought('l2', 'law', true), thought('g1', 'grace'), thought('g2', 'grace', true), thought('loose', null)];

  it('counts the points that leave, the thoughts under them, the plan text written under them and the locked points that stay', () => {
    // «law» holds only locked thoughts, so it is locked and stays; «grace» holds an open one.
    // Plan text: under «welcome» itself, under the sub-point of «law» (which stays), blank under «faith».
    const sermon = { outline, thoughts, planText: { welcome: 'Opening words', given: 'Under a sub-point', faith: '  ' } } as unknown as Sermon;
    expect(planReplacementCost(sermon)).toEqual({ leaving: ['welcome', 'grace', 'faith'], points: 3, thoughts: 3, written: 1, locked: 1 });
    expect(planReplacementCost({ outline: undefined, thoughts: [] } as unknown as Sermon)).toEqual({ leaving: [], points: 0, thoughts: 0, written: 0, locked: 0 });
    expect(countOutlinePoints(outline)).toBe(4);
    expect(countOutlinePoints(null)).toBe(0);
  });

  it('counts text written under a sub-point for its point, and text kept in the old per-section cells', () => {
    const open = { outline, thoughts: [], planText: { given: 'Under a sub-point' }, plan: { main: { outlinePoints: { grace: 'Old cell' } } } } as unknown as Sermon;
    expect(planReplacementCost(open)).toMatchObject({ points: 4, written: 2 });
  });

  it('counts rows, so a plan that names one point twice does not call the second row locked', () => {
    const doubled = { outline: { ...outline, main: [outline.main[1], outline.main[1]] }, thoughts: [] } as unknown as Sermon;
    expect(planReplacementCost(doubled)).toMatchObject({ points: 3, locked: 0 });
  });
});

describe('the points that stay when an agreed command runs', () => {
  it('are the ones locked by then and the ones the question did not name', () => {
    const asked = new Set(['welcome', 'grace']);
    // Since the question: «grace» got its last open thought locked, and «faith» was not named at all.
    const live = { outline, thoughts: [thought('w1', 'welcome'), thought('g1', 'grace', true)] } as unknown as Sermon;
    const stay = pointsThatStay(live, asked);
    expect([...stay].sort()).toEqual(['faith', 'grace', 'law']);
    expect(outlineCleared(live.outline, stay).main.map(point => point.id)).toEqual(['law', 'grace', 'faith']);
    expect(outlineCleared(live.outline, stay).introduction).toEqual([]);
  });
});
