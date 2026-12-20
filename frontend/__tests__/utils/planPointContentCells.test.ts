import { assemblePlanPoint, planPointContentCells, storedPlanPoint } from '@/utils/planPointMarkdown';
import { planSentences } from '@/utils/planThoughts';
import { planVerseWriter } from '@/utils/planVerses';

import type { OutlinePoint } from '@/models/models';

/**
 * BUG-20261201-plan-subpoints-empty-beside-generated-point: a point generated from thoughts landed whole in the
 * point's own cell — each sub-point's cues under a `###` inside it — while the sub-points' own cells said
 * «Пока нет содержания». The generated text of a sub-point belongs in that sub-point's cell.
 */
const point: OutlinePoint = {
  id: 'p',
  text: 'Свидетельства',
  subPoints: [
    { id: 's2', text: 'Какую награду получают жены служителей?', position: 2 },
    { id: 's1', text: 'Вы Христа помните?', position: 1 },
  ],
};

const generated = storedPlanPoint({
  turn: 'хорошо служившие → приобретают степень',
  groups: [
    { heading: 'Вы Христа помните?', cues: ['что вы помните о Нём'], sets: [], refs: [] },
    {
      heading: 'Какую награду получают жены служителей?',
      cues: ['честь служения'],
      sets: [{ label: 'две награды', items: ['степень', 'дерзновение'] }],
      refs: ['1 Тим. 3:13: хорошо служившие приготовляют себе высшую степень'],
    },
  ],
});

describe('planPointContentCells', () => {
  it('lays each sub-point group into its own cell and keeps the route in the point', () => {
    expect(planPointContentCells(generated, point)).toEqual({
      p: '**→ хорошо служившие → приобретают степень**',
      s1: '- что вы помните о Нём',
      s2: [
        '- честь служения',
        '',
        '**две награды**',
        '- степень',
        '- дерзновение',
        '',
        '*1 Тим. 3:13: хорошо служившие приготовляют себе высшую степень*',
      ].join('\n'),
    });
  });

  it('keeps the whole text in the point when the point has no sub-points', () => {
    expect(planPointContentCells(generated, { id: 'p' })).toEqual({ p: generated.content });
  });

  it('empties the point cell when the answer has no route, so an older text there is replaced', () => {
    const noTurn = storedPlanPoint({ turn: null, groups: [
      { heading: 'Вы Христа помните?', cues: ['что вы помните'], sets: [], refs: [] },
    ] });
    expect(planPointContentCells(noTurn, point)).toEqual({ p: '', s1: '- что вы помните' });
  });

  it('matches a heading the model wrote with other case, numbering or punctuation', () => {
    const content = '### 1. вы христа ПОМНИТЕ\n- a\n\n### «Какую награду получают жёны служителей»\n- b';
    expect(planPointContentCells({ content }, point)).toEqual({ p: '', s1: '- a', s2: '- b' });
  });

  it('pairs reworded headings with the remaining sub-points in order when their numbers agree', () => {
    const content = '**→ ход**\n\n### Память о Христе\n- a\n\n### Награда жён\n- b';
    expect(planPointContentCells({ content }, point)).toEqual({ p: '**→ ход**', s1: '- a', s2: '- b' });
  });

  it('keeps a group it cannot place in the point, heading and all, so nothing is lost', () => {
    const content = '**→ ход**\n\n### Вы Христа помните?\n- a\n\n### Что-то третье\n- c\n\n### И четвёртое\n- d';
    expect(planPointContentCells({ content }, point)).toEqual({
      p: '**→ ход**\n\n### Что-то третье\n- c\n\n### И четвёртое\n- d',
      s1: '- a',
    });
  });

  it('leaves a sub-point the answer has nothing for out of the cells, so its own words stay', () => {
    const content = '### Вы Христа помните?\n- a';
    expect(planPointContentCells({ content }, point)).toEqual({ p: '', s1: '- a' });
  });

  it('keeps the whole text in the point when the answer has no sub-point headings at all', () => {
    const content = '**→ ход**\n\n- a\n- b';
    expect(planPointContentCells({ content }, point)).toEqual({ p: content });
  });

  it('keeps sub-points apart whose titles differ only by a book number', () => {
    const books = { id: 'p', subPoints: [
      { id: 'c1', text: '1 Corinthians 13', position: 1 }, { id: 'c2', text: '2 Corinthians 13', position: 2 },
    ] };
    expect(planPointContentCells({ content: '### 2 Corinthians 13.\n- second\n\n### 1 Corinthians 13.\n- first' }, books))
      .toEqual({ p: '', c1: '- first', c2: '- second' });
  });

  it('fills two sub-points with the same title in turn', () => {
    const twins = { id: 'p', subPoints: [{ id: 'a', text: 'Example', position: 1 }, { id: 'b', text: 'Example', position: 2 }] };
    expect(planPointContentCells({ content: '### Example\n- one\n\n### Example\n- two' }, twins)).toEqual({ p: '', a: '- one', b: '- two' });
  });

  it('writes nothing for a group with only its heading, so a sub-point keeps its own words', () => {
    expect(planPointContentCells({ content: '**→ ход**\n\n### Вы Христа помните?\n\n### Какую награду получают жены служителей?\n- b' }, point))
      .toEqual({ p: '**→ ход**', s2: '- b' });
  });

  it('keeps the place of a same-titled sub-point the answer left empty, so the next group cannot take its cell', () => {
    const twins = { id: 'p', subPoints: [{ id: 'a', text: 'Testimony', position: 1 }, { id: 'b', text: 'Testimony', position: 2 }] };
    expect(planPointContentCells({ content: '### Testimony\n\n### Testimony\n- for the second' }, twins)).toEqual({ p: '', b: '- for the second' });
  });

  it('keeps a line break inside a cue from opening a heading of its own', () => {
    const { content } = storedPlanPoint({ turn: null, groups: [
      { heading: 'Вы Христа помните?', cues: ['first line\n### Какую награду получают жены служителей?\nmore'], sets: [], refs: [] },
    ] });
    expect(planPointContentCells({ content }, point)).toEqual({
      p: '', s1: '- first line ### Какую награду получают жены служителей? more',
    });
  });

  it('joins two groups the model wrote for the same sub-point', () => {
    const content = '### Вы Христа помните?\n- a\n\n### Вы Христа помните?\n- b';
    expect(planPointContentCells({ content }, point)).toEqual({ p: '', s1: '- a\n\n- b' });
  });

  it('finds the cell of a sub-point whose title has a sign of mark-up in it', async () => {
    const titled: OutlinePoint = { id: 'p', text: 'P', subPoints: [{ id: 'a', text: 'Милость < суд', position: 1 }, { id: 'b', text: 'Вера', position: 2 }] };
    const answer = assemblePlanPoint(
      { places: [], steps: [{ subPoint: 1, thoughts: [1], text: null, names: ['Милость'] }], lines: [{ sentence: '1.1', part: 'explanation', line: 'милость выше суда', weight: 'anchor' }] },
      { section: 'main', style: 'memory', language: 'ru', sentences: planSentences(['Милость выше суда.'], 'ru'), verses: planVerseWriter([], 'ru'), subPoints: titled.subPoints, thoughtSubPoints: ['a'], label: () => 'Объяснение' },
    );
    expect(planPointContentCells(answer, titled)).toEqual({ p: '', a: '**Объяснение:** Милость выше суда' });
  });

  it('lays an answer by the ids of its sub-points: of two with one title only the one it speaks for is written', () => {
    const twins = { id: 'p', subPoints: [{ id: 'a', text: 'Прощение', position: 1 }, { id: 'b', text: 'Прощение', position: 2 }] };
    const groups = [{ subPointId: 'b', title: 'Прощение', text: 'Бог прощает и сегодня' }];
    expect(planPointContentCells({ content: '### Прощение\n\nБог прощает и сегодня', groups }, twins)).toEqual({ p: '', b: 'Бог прощает и сегодня' });
    // Renamed and moved meanwhile, it is still the same sub-point; removed, its words stay in the point under their title.
    expect(planPointContentCells({ content: '', groups }, { id: 'p', subPoints: [{ id: 'b', text: 'Милость', position: 1 }, { id: 'a', text: 'Прощение', position: 2 }] })).toEqual({ p: '', b: 'Бог прощает и сегодня' });
    expect(planPointContentCells({ content: '', groups }, { id: 'p', subPoints: [twins.subPoints[0]] })).toEqual({ p: '### Прощение\n\nБог прощает и сегодня' });
  });

  it('takes words of his that look like a heading for words, not for the end of a group', () => {
    const groups = [{ subPointId: 's1', title: 'Вы Христа помните?', text: '### Зачем мы слушаем?\n\nСлова' }];
    expect(planPointContentCells({ content: '', groups }, point)).toEqual({ p: '', s1: '### Зачем мы слушаем?\n\nСлова' });
  });

  it('gives an older answer no cell when it cannot tell which of two same-titled sub-points is meant', () => {
    const twins = { id: 'p', subPoints: [{ id: 'a', text: 'Прощение', position: 1 }, { id: 'b', text: 'Прощение', position: 2 }] };
    expect(planPointContentCells({ content: '### Прощение\n- слова' }, twins)).toEqual({ p: '### Прощение\n- слова' });
  });
});
