import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import '@testing-library/jest-dom';

jest.mock('@locales/i18n', () => ({}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import ExegeticalPlanStepContent from '@/components/sermon/prep/ExegeticalPlanStepContent';
import { PreparationBindingFixture, PreparationPlanFixture } from '@test-utils/preparationPresentations';

import type { ExegeticalPlanNode } from '@/models/models';

function DocumentPlan({ value, onPlanChange, ...props }: Omit<React.ComponentProps<typeof ExegeticalPlanStepContent>, 'onEdit'> & {
  onPlanChange?: (nodes: ExegeticalPlanNode[]) => void;
}) {
  return <PreparationPlanFixture value={value} onPlanChange={onPlanChange}>{binding =>
    <ExegeticalPlanStepContent {...props} {...binding} />
  }</PreparationPlanFixture>;
}

describe('ExegeticalPlanStepContent', () => {
  it('renders builder and allows editing title', () => {
    render(<DocumentPlan value={[{ id: '1', title: 'A', children: [] }]} />);
    const input = screen.getByPlaceholderText('wizard.steps.exegeticalPlan.builder.placeholder');
    expect(input).toHaveValue('A');

    fireEvent.change(input, { target: { value: 'New Title' } });
    expect(input).toHaveValue('New Title');
  });

  it('adds a child and sibling, then deletes a node', async () => {
    render(<DocumentPlan value={[{ id: 'root', title: 'Root', children: [] }]} />);
    // Add child to root
    const addChildBtn = screen.getByTitle(/wizard.steps.exegeticalPlan.builder.tooltips.addChild/i);
    fireEvent.click(addChildBtn);
    // Add sibling to root (multiple buttons may exist after adding a child)
    const addSiblingBtns = screen.getAllByTitle(/wizard.steps.exegeticalPlan.builder.tooltips.addSibling/i);
    fireEvent.click(addSiblingBtns[0]);

    // There should be multiple inputs now
    const inputs = screen.getAllByPlaceholderText('wizard.steps.exegeticalPlan.builder.placeholder');
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    // Delete one node using delete button (multiple delete buttons exist)
    const deleteBtns = screen.getAllByTitle('wizard.steps.exegeticalPlan.builder.tooltips.delete');
    fireEvent.click(deleteBtns[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'common.delete' }));

    // The selected root and its child are removed; its sibling remains.
    await waitFor(() => expect(screen.getAllByPlaceholderText('wizard.steps.exegeticalPlan.builder.placeholder')).toHaveLength(1));
  });

  it('edits the tree and saves author intent separately', async () => {
    const onPlanChange = jest.fn();
    const onSaveAuthorIntent = jest.fn();
    render(
      <PreparationBindingFixture value="" onSave={onSaveAuthorIntent}>{authorIntentField =>
        <DocumentPlan value={[{ id: '1', title: 'A', children: [] }]} onPlanChange={onPlanChange} authorIntentField={authorIntentField} />
      }</PreparationBindingFixture>
    );

    const input = screen.getByPlaceholderText('wizard.steps.exegeticalPlan.builder.placeholder');
    fireEvent.change(input, { target: { value: 'Modified Title' } });

    expect(onPlanChange).toHaveBeenLastCalledWith([{ id: '1', title: 'Modified Title', children: [] }]);

    // Edit author intent
    const textarea = screen.getByPlaceholderText('wizard.steps.exegeticalPlan.authorIntent.placeholder');
    fireEvent.change(textarea, { target: { value: 'Intent' } });
    const saveIntentBtn = await screen.findByTitle(/actions.save/i);
    fireEvent.click(saveIntentBtn);
    await waitFor(() => expect(onSaveAuthorIntent).toHaveBeenCalledWith('Intent'));
  });

  it('toggles instruction visibility', () => {
    render(<DocumentPlan value={[{ id: '1', title: '', children: [] }]} />);
    const toggleBtn = screen.getByRole('button', { name: /wizard.steps.exegeticalPlan.instruction.show/i });
    fireEvent.click(toggleBtn);
    expect(screen.getByText('wizard.steps.exegeticalPlan.simpleStudy.title')).toBeInTheDocument();
  });

  it('keeps deletion in the open document', async () => {
    const onPlanChange = jest.fn();
    const root = { id: 'root', title: 'Root', children: [{ id: 'child', title: 'Child', children: [] }] };
    render(<DocumentPlan value={[root]} onPlanChange={onPlanChange} />);
    const deleteButtons = screen.getAllByTitle('wizard.steps.exegeticalPlan.builder.tooltips.delete');
    fireEvent.click(deleteButtons[1]);
    fireEvent.click(await screen.findByRole('button', { name: 'common.delete' }));
    await waitFor(() => expect(onPlanChange).toHaveBeenLastCalledWith([{ ...root, children: [] }]));
    expect(screen.getByPlaceholderText('wizard.steps.exegeticalPlan.builder.placeholder')).toHaveValue('Root');
    expect(screen.queryByRole('button', { name: 'buttons.save' })).not.toBeInTheDocument();
  });
});
