import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { PlanDraftRecoveryBar, recoveredCells } from '@/(pages)/(private)/sermons/[id]/plan/PlanDraftRecoveryBar';

import type { Sermon } from '@/models/models';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const sermon = {
  id: 's1', userId: 'u1', title: 'T', verse: '', date: '2026-09-28', thoughts: [],
  outline: {
    introduction: [],
    main: [{ id: 'p1', text: 'Grace', subPoints: [{ id: 'sp1', text: 'Given freely', position: 1 }] }],
    conclusion: [],
  },
  planText: { p1: 'Newer text written on the phone', sp1: 'Same everywhere' },
} as unknown as Sermon;

describe('offering back text a previous session left', () => {
  it('names each card and shows what would come back beside what the server holds now', () => {
    const cells = recoveredCells({ p1: 'Yesterday on the laptop', sp1: 'Same everywhere' }, sermon);
    expect(cells.map(cell => cell.name)).toEqual(['1 · Grace', '1.1 · Given freely']);
    render(<PlanDraftRecoveryBar cells={cells} onRestore={jest.fn()} onDiscard={jest.fn()} />);
    expect(screen.getByText('1 · Grace')).toBeInTheDocument();
    expect(screen.getByText('Yesterday on the laptop')).toBeInTheDocument();
    expect(screen.getByText('Newer text written on the phone')).toBeInTheDocument();
    expect(screen.getByText('plan.draftRecoverySameOnServer')).toBeInTheDocument();
  });

  it('reads what the server holds in the old storage shape too', () => {
    const older = { ...sermon, planText: undefined, plan: { introduction: { outline: '', outlinePoints: {} }, main: { outline: '', outlinePoints: { p1: 'Stored the old way' } }, conclusion: { outline: '', outlinePoints: {} } } } as unknown as Sermon;
    const [cell] = recoveredCells({ p1: 'From the draft' }, older);
    expect(cell.current).toBe('Stored the old way');
  });
});


it('asks before discarding recovered cells and preserves them when declined', async () => {
  const discard = jest.fn();
  render(<PlanDraftRecoveryBar cells={recoveredCells({ p1: 'Last unsubmitted words' }, sermon)} onRestore={jest.fn()} onDiscard={discard} />);
  fireEvent.click(screen.getByText('plan.draftRecoveryDiscard'));
  expect(discard).not.toHaveBeenCalled();
  expect(await screen.findByRole('dialog', { name: 'common.discardText.title' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'common.discardText.keep' }));
  expect(discard).not.toHaveBeenCalled();
  expect(screen.getByText('Last unsubmitted words')).toBeInTheDocument();

  fireEvent.click(screen.getByText('plan.draftRecoveryDiscard'));
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardText.confirm' }));
  await waitFor(() => expect(discard).toHaveBeenCalledTimes(1));
});


it('does not let an old confirmation discard replacement recovered words', async () => {
  const discard = jest.fn();
  const oldCells = recoveredCells({ p1: 'First recovered copy' }, sermon);
  const nextCells = recoveredCells({ p1: 'Replacement recovered copy' }, sermon);
  const view = render(<PlanDraftRecoveryBar subject="sermon" cells={oldCells} onRestore={jest.fn()} onDiscard={discard} />);
  fireEvent.click(screen.getByText('plan.draftRecoveryDiscard'));
  await screen.findByRole('dialog', { name: 'common.discardText.title' });
  view.rerender(<PlanDraftRecoveryBar subject="sermon" cells={nextCells} onRestore={jest.fn()} onDiscard={discard} />);
  fireEvent.click(screen.getByRole('button', { name: 'common.discardText.confirm' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(discard).not.toHaveBeenCalled();
  expect(screen.getByText('Replacement recovered copy')).toBeInTheDocument();
});


it('shows the selected physical copy when two alternatives have equal words', () => {
  const copies = ['first', 'second'].map(key => ({ id: 'p1', key, text: 'Same words', sourceRecord: { value: 'Same words', savedAt: 1 } }));
  const choose = jest.fn();
  render(<PlanDraftRecoveryBar cells={recoveredCells({ p1: 'Same words' }, sermon, copies, [copies[1]])} onChoose={choose} onRestore={jest.fn()} onDiscard={jest.fn()} />);
  expect(screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' })).toHaveValue('second');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'first' } });
  expect(choose).toHaveBeenCalledWith('p1', 'first');
});


it('compares visible working words, including a deliberate empty cell, without changing either input', () => {
  const working = Object.freeze({ p1: '', sp1: 'Visible child words' });
  const original = JSON.stringify(sermon);
  const cells = recoveredCells({ p1: 'Other main words', sp1: 'Other child words' }, sermon, [], [], working);
  expect(cells.map(cell => cell.current)).toEqual(['', 'Visible child words']);
  expect(working).toEqual({ p1: '', sp1: 'Visible child words' });
  expect(JSON.stringify(sermon)).toBe(original);
});

it('uses canonical legacy text only when a working field is absent', () => {
  const older = { ...sermon, planText: undefined, plan: { introduction: { outline: '', outlinePoints: {} }, main: { outline: '', outlinePoints: { p1: 'Stored the old way', sp1: 'Stored child words' } }, conclusion: { outline: '', outlinePoints: {} } } } as unknown as Sermon;
  const cells = recoveredCells({ p1: 'Other main words', sp1: 'Other child words' }, older, [], [], { sp1: '' });
  expect(cells.map(cell => cell.current)).toEqual(['Stored the old way', '']);
  expect(cells.map(cell => cell.name)).toEqual(['1 · Grace', '1.1 · Given freely']);
});

/**
 * BUG-20261221-plan-answer-offered-again-after-taken: the text from last time is a plan text, and it reads like the plan —
 * a generated point came back as `**Объяснение:**` and quoted verse marks, raw Markdown no one reads on the plan itself.
 */
it('shows the waiting words and the words in the plan as the plan shows them, not as Markdown marks', () => {
  const recovered = '*Luke 15:18:* "I will arise"\n\n**Explanation:**\n- the son decides';
  render(<PlanDraftRecoveryBar cells={recoveredCells({ p1: recovered }, sermon)} onRestore={jest.fn()} onDiscard={jest.fn()} />);
  // Both go through the plan's own Markdown reader (react-markdown is stubbed in Jest as `data-testid="markdown"`).
  expect(screen.getAllByTestId('markdown').map(node => node.textContent)).toEqual([recovered, 'Newer text written on the phone']);
});
