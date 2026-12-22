import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { PlanPointOffer, PlanPointRequest, PlanQuietOffers, type PlanOfferActions } from '@/(pages)/(private)/sermons/[id]/plan/PlanPointOffer';

import type { PlanNode } from '@/(pages)/(private)/sermons/[id]/plan/planNodes';
import type { PlanOffer } from '@/(pages)/(private)/sermons/[id]/plan/planOffers';
import type { PlanPointResult } from '@/(pages)/(private)/sermons/[id]/plan/planPointResult.client';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));

const nodes: PlanNode[] = [
  { id: 'p', heading: '', label: '1', kind: 'point' },
  { id: 'a', heading: 'First step', label: '1.1', kind: 'subPoint' },
  { id: 'b', heading: 'Second step', label: '1.2', kind: 'subPoint' },
];
const offer = (over: Partial<PlanOffer> = {}): PlanOffer => ({ id: 'one', kind: 'ai', order: 'later', cells: { p: 'New words' }, fresh: false, outdated: false, retire: jest.fn(), ...over });
const actions = (): jest.Mocked<PlanOfferActions> => ({ take: jest.fn().mockResolvedValue(undefined), keep: jest.fn(), show: jest.fn() });
const card = (given: PlanOffer, act_: PlanOfferActions, over: Partial<Parameters<typeof PlanPointOffer>[0]> = {}) => (
  // Keyed as the screens key it: other words are another question.
  <PlanPointOffer key={given.id} pointId="p" offer={given} nodes={nodes.slice(0, 1)} visible={{ p: 'Saved words' }} format={(_id, text) => text}
    unsaved={false} opened={false} busy={false} actions={act_} {...over} />
);
const button = (name: string) => screen.getByRole('button', { name });

/** «Понятные кнопки» (owner, 2026-12-21): two of them, each names what stays, and either finishes the matter. */
describe('the two buttons', () => {
  it.each([
    ['a new text of the AI', { kind: 'ai', order: 'later' }, 'plan.offer.aiTitle', ['plan.offer.takeNew', 'plan.offer.keepOld']],
    ['words typed later on this device', { kind: 'device', order: 'later' }, 'plan.offer.deviceTitle', ['plan.offer.takeNew', 'plan.offer.keepOld']],
    ['words of an unknown time', { kind: 'device', order: 'unknown' }, 'plan.offer.unknownTitle', ['plan.offer.takeThis', 'plan.offer.keepPlan']],
    ['words typed earlier', { kind: 'device', order: 'earlier' }, 'plan.offer.earlierTitle', ['plan.offer.takeEarlier', 'plan.offer.dropEarlier']],
  ] as const)('say what they do for %s', (_name, over, title, names) => {
    render(card(offer(over), actions()));
    const section = screen.getByRole('region', { name: title });
    const presses = within(section).getAllByRole('button').filter((each) => !each.hasAttribute('aria-pressed'));
    expect(presses.map(({ textContent }) => textContent)).toEqual(names);
    expect(screen.queryAllByText('plan.offer.unknownHint')).toHaveLength(over.order === 'unknown' ? 1 : 0);
  });

  it('puts a text in once, however often the button is pressed while it is being saved', async () => {
    let saved = () => undefined as void;
    const all = actions();
    all.take.mockReturnValue(new Promise<void>((resolve) => { saved = resolve; }));
    const given = offer();
    render(card(given, all));
    fireEvent.click(button('plan.offer.takeNew'));
    fireEvent.click(button('plan.offer.takeNew'));
    expect(button('plan.offer.keepOld')).toBeDisabled();
    await act(async () => { saved(); });
    expect(all.take.mock.calls).toEqual([['p', given]]);
    expect(button('plan.offer.takeNew')).toBeEnabled();
  });

  it('lets an answer of the AI go without a question: it can be asked for again', async () => {
    const all = actions(), given = offer();
    render(card(given, all));
    fireEvent.click(button('plan.offer.keepOld'));
    await waitFor(() => expect(all.keep).toHaveBeenCalledWith(given));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before letting go of words typed by hand, and keeps them when he changes his mind', async () => {
    const all = actions(), given = offer({ kind: 'device' });
    render(card(given, all));
    fireEvent.click(button('plan.offer.keepOld'));
    expect(await screen.findByRole('dialog', { name: 'common.discardText.title' })).toBeInTheDocument();
    fireEvent.click(button('common.discardText.keep'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(all.keep).not.toHaveBeenCalled();
    expect(screen.getByTestId('plan-point-offer')).toHaveTextContent('New words');

    fireEvent.click(button('plan.offer.keepOld'));
    fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
    await waitFor(() => expect(all.keep).toHaveBeenCalledTimes(1));
  });

  it('does not let a question about old words answer for the words that came in their place', async () => {
    const all = actions();
    const view = render(card(offer({ kind: 'device', cells: { p: 'First words' } }), all));
    fireEvent.click(button('plan.offer.keepOld'));
    await screen.findByRole('dialog', { name: 'common.discardText.title' });
    view.rerender(card(offer({ id: 'two', kind: 'device', cells: { p: 'Words that came later' } }), all));
    const confirm = screen.queryByRole('button', { name: 'common.discardText.confirm' });
    if (confirm) fireEvent.click(confirm);
    await act(async () => undefined);
    expect(all.keep).not.toHaveBeenCalled();
    expect(screen.getByTestId('plan-point-offer')).toHaveTextContent('Words that came later');
  });

  it('waits while another text of the point is being written', () => {
    render(card(offer(), actions(), { busy: true }));
    expect(button('plan.offer.takeNew')).toBeDisabled();
    expect(button('plan.offer.keepOld')).toBeDisabled();
  });
});

/**
 * «Я ожидал, чтобы окажется новый, а дальше, если захочу, то уже могу посмотреть разницу» — and the comparison first when
 * «не сохранил, и ты зашёл» (owner, 2026-12-21).
 */
describe('which of the texts he meets first', () => {
  const pressed = () => within(screen.getByRole('group', { name: 'plan.offer.viewLabel' })).getAllByRole('button', { pressed: true }).map(({ textContent }) => textContent);
  const marks = () => screen.getByTestId('plan-point-offer').querySelectorAll('del, ins').length;

  it('puts the text he has just asked for in its place, and shows the old one and the difference when he wants them', () => {
    const all = actions(), onResize = jest.fn();
    render(card(offer({ fresh: true }), all, { onResize }));
    const section = screen.getByTestId('plan-point-offer');
    expect(pressed()).toEqual(['plan.offer.viewNew']);
    expect(section).toHaveTextContent('New words');
    expect(section).not.toHaveTextContent('Saved words');
    // How much changes is said before he opens the difference.
    expect(button('plan.offer.viewDifference −1 +1')).toBeInTheDocument();

    fireEvent.click(button('plan.offer.viewOld'));
    expect(pressed()).toEqual(['plan.offer.viewOld']);
    expect(section).toHaveTextContent('Saved words');
    expect(section).not.toHaveTextContent('New words');
    expect(section).toHaveTextContent('plan.offer.standsSaved');

    fireEvent.click(button('plan.offer.viewDifference −1 +1'));
    expect(marks()).toBe(2);
    expect(section).toHaveTextContent('plan.offer.againstSaved');

    fireEvent.click(button('plan.offer.viewNew'));
    expect(marks()).toBe(0);
    // Every view has its own height, and looking is not an answer.
    expect(onResize).toHaveBeenCalledTimes(3);
    for (const press of [all.take, all.keep, all.show]) expect(press).not.toHaveBeenCalled();
  });

  it('opens a text he left undecided and came back to as what was and what comes', () => {
    render(card(offer(), actions()));
    expect(pressed()).toEqual(['plan.offer.viewDifference −1 +1 ']);
    expect(marks()).toBe(2);
  });

  it('opens the comparison over words he has typed and not saved: they are nowhere else', () => {
    render(card(offer({ fresh: true }), actions(), { unsaved: true }));
    expect(pressed()).toEqual(['plan.offer.viewDifference −1 +1 ']);
    fireEvent.click(button('plan.offer.viewOld'));
    expect(screen.getByTestId('plan-point-offer')).toHaveTextContent('plan.offer.standsUnsaved');
  });

  it('keeps the view he has chosen while the screen is drawn again, and starts anew for other words', () => {
    const view = render(card(offer({ fresh: true }), actions()));
    fireEvent.click(button('plan.offer.viewOld'));
    view.rerender(card(offer({ fresh: true }), actions()));
    expect(pressed()).toEqual(['plan.offer.viewOld']);
    view.rerender(card(offer({ id: 'two', fresh: true, cells: { p: 'Newer words' } }), actions()));
    expect(pressed()).toEqual(['plan.offer.viewNew']);
  });

  it.each([
    ['unknown', ['plan.offer.viewThis', 'plan.offer.viewPlan']],
    ['earlier', ['plan.offer.viewEarlier', 'plan.offer.viewPlan']],
  ] as const)('does not call a text new when its place in time is %s', (order, names) => {
    render(card(offer({ kind: 'device', order }), actions()));
    expect(within(screen.getByRole('group')).getAllByRole('button').slice(0, 2).map(({ textContent }) => textContent)).toEqual(names);
  });

  it('shows the whole point in every view: the steps that do not change stand in each', () => {
    render(card(offer({ fresh: true, cells: { a: 'Step one, again' } }), actions(), { nodes, visible: { p: '', a: 'Step one', b: 'Step two' } }));
    const section = screen.getByTestId('plan-point-offer');
    const steps = () => within(section).getAllByRole('heading', { level: 5 }).map((step) => step.nextElementSibling!.textContent);
    expect(steps()).toEqual(['Step one, again', 'Step two']);
    fireEvent.click(button('plan.offer.viewOld'));
    expect(steps()).toEqual(['Step one', 'Step two']);
    // The point has steps and no words of its own: nothing is said about its empty cell.
    expect(section).not.toHaveTextContent('plan.noContentYet');
  });

  it('says that a step has no words in the text he looks at', () => {
    render(card(offer({ kind: 'device', cells: { a: '' } }), actions(), { nodes, visible: { a: 'Step one', b: 'Step two' } }));
    fireEvent.click(button('plan.offer.viewNew'));
    expect(screen.getByRole('heading', { name: /First step/ }).nextElementSibling).toHaveTextContent('plan.noContentYet');
  });
});

describe('what the comparison shows', () => {
  it('shows the words as the plan shows them, not their Markdown marks', () => {
    render(card(offer({ cells: { p: '**Explanation:**\n\n- He *went* at once' } }), actions(), { visible: { p: '**Explanation:**\n\n- He *stayed* at home' } }));
    const section = screen.getByTestId('plan-point-offer');
    expect(section.querySelector('del')).toHaveTextContent('−He stayed at home');
    expect(section.querySelector('ins')).toHaveTextContent('+He went at once');
    expect(section.textContent).not.toMatch(/\*/);
  });

  it('compares the steps that change and leaves the others as they stand, each under its name', () => {
    render(card(offer({ cells: { a: 'Step one, again' } }), actions(), { nodes, visible: { p: '', a: 'Step one', b: 'Step two' } }));
    const section = screen.getByTestId('plan-point-offer');
    expect(within(section).getAllByRole('heading', { level: 5 }).map(({ textContent }) => textContent)).toEqual(['1.1First step', '1.2Second step']);
    expect(section.querySelectorAll('del, ins')).toHaveLength(2);
    expect(section).toHaveTextContent('Step two');
  });

  it('shows by the indent that a line moved out of the one it hung on', () => {
    render(card(offer({ cells: { p: '- When we help:\n- We pray' } }), actions(), { visible: { p: '- When we help:\n  - We pray' } }));
    const [gone, came] = ['del', 'ins'].map((tag) => document.querySelector(tag)?.lastElementChild as HTMLElement);
    expect([gone.textContent, came.textContent]).toEqual(['We pray', 'We pray']);
    expect(gone.style.paddingInlineStart).toBe('1.25rem');
    expect(came.style.paddingInlineStart).toBe('');
  });

  it('shows a text for an empty point as a text: there is nothing to compare it with', () => {
    render(card(offer({ kind: 'device' }), actions(), { visible: { p: '' } }));
    const section = screen.getByTestId('plan-point-offer');
    expect(section.querySelectorAll('del, ins')).toHaveLength(0);
    expect(section).toHaveTextContent('New words');
    expect(screen.queryByText('plan.offer.goes')).not.toBeInTheDocument();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('says that the comparison is with words he has not saved, and that the thoughts have changed since', () => {
    render(card(offer({ outdated: true }), actions(), { unsaved: true }));
    expect(screen.getByText('plan.offer.againstUnsaved')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('plan.offer.outdated');
  });

  it('puts away a comparison he opened himself, without an answer', () => {
    const all = actions();
    const view = render(card(offer({ order: 'earlier' }), all, { opened: true }));
    fireEvent.click(button('plan.offer.hide'));
    expect(all.show).toHaveBeenCalledWith('p');
    view.rerender(card(offer(), all));
    expect(screen.queryByRole('button', { name: 'plan.offer.hide' })).not.toBeInTheDocument();
  });
});

it('names every other text of the point in one line of its own, and opens the one he asks for', () => {
  const show = jest.fn();
  render(<PlanQuietOffers pointId="p" show={show} offers={[
    offer({ id: 'ai' }), offer({ id: 'typed', kind: 'device', order: 'unknown' }), offer({ id: 'old', kind: 'device', order: 'earlier' }),
  ]} />);
  expect(screen.getAllByRole('status').map(({ firstChild }) => firstChild!.textContent)).toEqual(['plan.offer.quietNew', 'plan.offer.quietDevice', 'plan.offer.quietEarlier']);
  fireEvent.click(screen.getAllByRole('button', { name: 'plan.offer.show' })[2]);
  expect(show).toHaveBeenCalledWith('p', 'old');
});

describe('a request that has no answer yet', () => {
  const request = (over: object) => ({ kind: 'pending', id: 'request', ...over }) as unknown as Exclude<PlanPointResult, { kind: 'ready' }>;
  const shown = (result: Exclude<PlanPointResult, { kind: 'ready' }>, waiting = false) => {
    const presses = { onCheck: jest.fn(), onResume: jest.fn(), onDismiss: jest.fn() };
    render(<PlanPointRequest result={result} waiting={waiting} busy={false} {...presses} />);
    return presses;
  };

  it('has nothing to press while the screen waits by itself', () => {
    shown(request({}), true);
    expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultWaiting');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers a check only when the answer is late, and a new start only where none was made', () => {
    const late = shown(request({}));
    expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultLate');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(button('plan.pointResultCheck'));
    expect(late.onCheck).toHaveBeenCalledTimes(1);
  });

  it('can start again a request that never reached the server', () => {
    const { onResume } = shown(request({ receiptMissing: true }));
    expect(screen.getByRole('status')).toHaveTextContent('plan.pointResultNotStarted');
    fireEvent.click(button('plan.pointResultResume'));
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('names a failure in its own words and goes away when he has read it', () => {
    const { onDismiss } = shown(request({ kind: 'failed', message: 'errors.failedToGenerateContent' }));
    expect(screen.getByRole('status')).toHaveTextContent('errors.failedToGenerateContent');
    fireEvent.click(button('plan.pointResultDismiss'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
