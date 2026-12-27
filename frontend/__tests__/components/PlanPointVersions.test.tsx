import { fireEvent, render, screen } from '@testing-library/react';

import { PlanPointRequest, PlanVersionCell, PlanVersionNotes, PlanVersionTurn, versionSaveLabel } from '@/(pages)/(private)/sermons/[id]/plan/PlanPointVersions';

import type { PlanPointResult } from '@/(pages)/(private)/sermons/[id]/plan/planPointResult.client';
import type { PlanVersion } from '@/(pages)/(private)/sermons/[id]/plan/planVersions';
import type { PlanVersionActions, ShownVersions } from '@/(pages)/(private)/sermons/[id]/plan/usePlanPointVersions';

jest.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, values?: Record<string, unknown>) => values ? `${key} ${Object.values(values).filter((value) => value !== undefined).join('/')}`.trim() : key,
  i18n: { language: 'en' },
}) }));

const version = (over: Partial<PlanVersion> = {}): PlanVersion => ({ id: 'one', from: ['one'], kind: 'ai', order: 'later', cells: { p: 'New words' }, fresh: false, outdated: false, ...over });
const standing = version({ id: 'standing', from: [], kind: 'standing', order: 'earlier', cells: {} });
const shown = (list: PlanVersion[], at: number, over: Partial<ShownVersions> = {}): ShownVersions => ({
  list, at, shown: list[at], comparable: list[at].kind !== 'standing' && list.some(({ kind }) => kind === 'standing'), compared: false, standing: {}, writing: false, settling: false, ...over,
});
const actions = (): jest.Mocked<PlanVersionActions> => ({ turn: jest.fn(), compare: jest.fn(), goToSource: jest.fn(), decide: jest.fn(), write: jest.fn() });
const button = (name: RegExp | string) => screen.getByRole('button', { name });

/** «Мне понравился 3 Листать во времени» (owner, 2026-12-22): one count with two arrows in place of a row of buttons. */
describe('‹ 2 of 3 ›', () => {
  const three = [version({ id: 'early' }), standing, version({ id: 'new' })];

  it('turns one version at a time and stops at the ends', () => {
    const all = actions();
    const view = render(<PlanVersionTurn pointId="p" versions={shown(three, 1)} actions={all} />);
    fireEvent.click(button('plan.versions.earlier'));
    fireEvent.click(button('plan.versions.later'));
    expect(all.turn.mock.calls).toEqual([['p', -1], ['p', 1]]);
    view.rerender(<PlanVersionTurn pointId="p" versions={shown(three, 0)} actions={all} />);
    expect(button('plan.versions.earlier')).toBeDisabled();
    view.rerender(<PlanVersionTurn pointId="p" versions={shown(three, 2)} actions={all} />);
    expect(button('plan.versions.later')).toBeDisabled();
  });

  it('says aloud where the turn has led: the focus stays on the arrow, and its name is the same', () => {
    const view = render(<PlanVersionTurn pointId="p" versions={shown(three, 2)} actions={actions()} />);
    const said = view.container.querySelector('[aria-live=polite]');
    expect(said).toHaveTextContent('plan.versions.count 3/3');
    view.rerender(<PlanVersionTurn pointId="p" versions={shown(three, 1)} actions={actions()} />);
    expect(view.container.querySelector('[aria-live=polite]')).toBe(said);
    expect(said).toHaveTextContent('plan.versions.count 2/3');
  });

  it('says which of how many it is, and shows the difference on a press of the count', () => {
    const all = actions();
    const view = render(<PlanVersionTurn pointId="p" versions={shown(three, 2)} actions={all} />);
    const count = button('plan.versions.count 3/3. plan.versions.difference');
    expect(count).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(count);
    expect(all.compare).toHaveBeenCalledWith('p');
    view.rerender(<PlanVersionTurn pointId="p" versions={shown(three, 2, { compared: true })} actions={all} />);
    expect(button(/count 3\/3/)).toHaveAttribute('aria-pressed', 'true');
    // The text that stands is what the others are compared with: it has no difference of its own.
    view.rerender(<PlanVersionTurn pointId="p" versions={shown(three, 1)} actions={all} />);
    expect(button('plan.versions.count 2/3')).toBeDisabled();
  });

  it('holds still while a decision is being saved, and is not there when there is one text only', () => {
    const view = render(<PlanVersionTurn pointId="p" versions={shown(three, 2, { settling: true })} actions={actions()} />);
    screen.getAllByRole('button').forEach((each) => expect(each).toBeDisabled());
    view.rerender(<PlanVersionTurn pointId="p" versions={shown([version()], 0)} actions={actions()} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([['ai', 'plan.versions.save'], ['device', 'plan.versions.save'], ['standing', 'plan.versions.keep'], ['saved', 'plan.versions.keep']] as const)(
    'names what the Save does on a version of the kind %s', (kind, label) => {
      expect(versionSaveLabel(shown([version({ kind })], 0))).toBe(label);
    });
});

/** «Вернулся, как-то тебе значочек. Вот, новый есть, сгенерировали, но не сохранили» (owner, 2026-12-22). */
describe('the line about what he has not decided', () => {
  const line = (versions: ShownVersions) => {
    const view = render(<PlanVersionNotes versions={versions} />);
    const said = screen.queryAllByRole('status').map(({ textContent }) => textContent);
    view.unmount();
    return said;
  };
  const day = new Date(2026, 0, 19, 12).getTime();

  it('names the day the text has waited since', () => {
    expect(line(shown([standing, version({ madeAtMs: day })], 1))).toEqual([expect.stringMatching(/^plan\.versions\.undecidedSince January 19/)]);
    // It stays while he turns the versions over: the matter is still open.
    expect(line(shown([standing, version({ madeAtMs: day })], 0))).toHaveLength(1);
    expect(line(shown([version({ madeAtMs: day })], 0))).toEqual([expect.stringMatching(/^plan\.versions\.newSince January 19/)]);
    expect(line(shown([version({ kind: 'device', madeAtMs: day })], 0))).toEqual([expect.stringMatching(/^plan\.versions\.yoursSince January 19/)]);
  });

  it('names the hour when it was today, and no day it does not know', () => {
    const now = new Date();
    expect(line(shown([standing, version({ madeAtMs: now.getTime() })], 1))[0]).toMatch(/undecidedSince \d{1,2}:\d{2}/);
    expect(line(shown([standing, version()], 1))).toEqual(['plan.versions.undecided']);
    expect(line(shown([version({ kind: 'device' })], 0))).toEqual(['plan.versions.yours']);
  });

  it('is silent about a text he has just asked for, and while he writes', () => {
    expect(line(shown([standing, version({ fresh: true, madeAtMs: day })], 1))).toEqual([]);
    expect(line(shown([standing, version({ madeAtMs: day })], 0, { writing: true }))).toEqual([]);
  });

  it('says that the order is not known, and that the thoughts have changed since the request', () => {
    expect(line(shown([standing, version({ order: 'unknown', madeAtMs: day })], 1))).toEqual(['plan.versions.unknown']);
    // Two answers of an empty point: there is no text to be later or earlier than, and which answer came first is known.
    expect(line(shown([version({ id: 'early', order: 'unknown', madeAtMs: day }), version({ id: 'new', order: 'unknown', madeAtMs: day + 1 })], 0)))
      .toEqual(['plan.versions.undecidedSince January 19']);
    expect(line(shown([standing, version({ fresh: true, outdated: true })], 1))).toEqual(['plan.versions.outdated']);
  });
});

describe('the words of a version', () => {
  const cell = (cells: Record<string, string>, under: Record<string, string>, over: Partial<ShownVersions> = {}, nodeId = 'p') => render(
    <PlanVersionCell nodeId={nodeId} versions={shown([standing, version({ cells })], 1, { standing: under, ...over })} format={(_id, text) => text} legend>
      {(markdown) => <article>{markdown}</article>}
    </PlanVersionCell>);

  it('stand as a text until he asks for the difference', () => {
    const { container } = cell({ p: 'New words' }, { p: 'Saved words' });
    expect(screen.getByRole('article')).toHaveTextContent('New words');
    expect(container.querySelectorAll('del, ins')).toHaveLength(0);
  });

  it('stand over the words of the plan, line under line, as the plan shows them and not as their Markdown marks', () => {
    const { container } = cell({ p: '**Explanation:**\n\n- He *went* at once' }, { p: '**Explanation:**\n\n- He *stayed* at home' }, { compared: true });
    expect(container.querySelector('del')).toHaveTextContent('−He stayed at home');
    expect(container.querySelector('ins')).toHaveTextContent('+He went at once');
    expect(container.textContent).not.toMatch(/\*/);
    expect(container).toHaveTextContent('plan.versions.goes');
    expect(container).toHaveTextContent('plan.versions.comes');
  });

  it('leave a cell that does not change as it stands, in the comparison too', () => {
    const { container } = cell({ a: 'Step one, again' }, { a: 'Step one', b: 'Step two' }, { compared: true }, 'b');
    expect(screen.getByRole('article')).toHaveTextContent('Step two');
    expect(container.querySelectorAll('del, ins')).toHaveLength(0);
  });

  it('show by the indent that a line moved out of the one it hung on', () => {
    cell({ p: '- When we help:\n- We pray' }, { p: '- When we help:\n  - We pray' }, { compared: true });
    const [gone, came] = ['del', 'ins'].map((tag) => document.querySelector(tag)?.lastElementChild as HTMLElement);
    expect([gone.textContent, came.textContent]).toEqual(['We pray', 'We pray']);
    expect(gone.style.paddingInlineStart).toBe('1.25rem');
    expect(came.style.paddingInlineStart).toBe('');
  });
});

describe('a request that has no answer yet', () => {
  const request = (over: object) => ({ kind: 'pending', id: 'request', ...over }) as unknown as Exclude<PlanPointResult, { kind: 'ready' }>;
  const drawn = (result: Exclude<PlanPointResult, { kind: 'ready' }>, waiting = false) => {
    const presses = { onCheck: jest.fn(), onResume: jest.fn(), onDismiss: jest.fn() };
    render(<PlanPointRequest result={result} waiting={waiting} busy={false} {...presses} />);
    return presses;
  };

  it('has nothing to press while the screen waits by itself', () => {
    drawn(request({}), true);
    expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultWaiting');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers a check only when the answer is late, and a new start only where none was made', () => {
    const late = drawn(request({}));
    expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultLate');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(button('plan.pointResultCheck'));
    expect(late.onCheck).toHaveBeenCalledTimes(1);
  });

  it('can start again a request that never reached the server', () => {
    const { onResume } = drawn(request({ receiptMissing: true }));
    expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultNotStarted');
    fireEvent.click(button('plan.pointResultResume'));
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('names a failure in its own words and goes away when he has read it', () => {
    const { onDismiss } = drawn(request({ kind: 'failed', message: 'errors.failedToGenerateContent' }));
    expect(screen.getByRole('status')).toHaveTextContent('errors.failedToGenerateContent');
    fireEvent.click(button('plan.pointResultDismiss'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
