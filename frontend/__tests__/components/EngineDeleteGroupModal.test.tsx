import { fireEvent, render, screen, within } from '@testing-library/react';

import { EngineDeleteGroupModal } from '@/components/groups/EngineDeleteGroupModal';

const mockDeleteGroup = jest.fn();

jest.mock('@/hooks/useGroupDataDocument', () => ({
  useGroupDataDocument: () => ({
    document: { recoveryIdentity: 'group-delete' },
    group: { title: 'Group to keep' },
    status: { phase: 'saved', canRemove: true },
    loading: false,
    deleteGroupDetail: mockDeleteGroup,
  }),
}));

it('cancels deletion from the groups list without asking the editor to remove the group', () => {
  const close = jest.fn(), deleted = jest.fn();
  render(<EngineDeleteGroupModal groupId="group" onClose={close} onDeleted={deleted} />);
  const dialog = screen.getByRole('dialog', { name: 'workspaces.groups.actions.deleteConfirmTitle' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'common.cancel' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(mockDeleteGroup).not.toHaveBeenCalled();
  expect(deleted).not.toHaveBeenCalled();
});
