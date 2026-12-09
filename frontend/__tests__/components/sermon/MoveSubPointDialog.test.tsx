import { fireEvent, render, screen, within } from '@testing-library/react';

import MoveSubPointDialog from '@/components/column/MoveSubPointDialog';

import type { SermonOutline } from '@/models/models';

jest.mock('@locales/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string, values?: { subPoint?: string }) =>
    values?.subPoint ? `${key} ${values.subPoint}` : key }),
}));

it('names each gap after a same-named sub-point and keeps other titles in full', () => {
  const longTitle = 'This unique closing example has a long name that still fits inside the dialog';
  const outline: SermonOutline = {
    introduction: [{ id: 'opening', text: 'Opening', subPoints: [{ id: 'moving', text: 'Question', position: 1000 }] }],
    main: [{ id: 'receiving', text: 'Receiving point', subPoints: [
      { id: 'first', text: 'Example', position: 1000 },
      { id: 'second', text: 'Example', position: 3000 },
      { id: 'long', text: longTitle, position: 5000 },
    ] }],
    conclusion: [],
  };
  const onMove = jest.fn();
  render(<MoveSubPointDialog outline={outline} subPointId="moving" lockedPointIds={new Set()}
    onMove={onMove} onPromote={jest.fn()} onClose={jest.fn()} />);

  const receiving = within(screen.getByRole('group', { name: 'Receiving point' }));
  expect(receiving.getByRole('button', { name: `structure.moveSubPointAfter ${longTitle}` })).toBeEnabled();
  fireEvent.click(receiving.getByRole('button', { name: 'structure.moveSubPointAfter Example (1)' }));
  fireEvent.click(receiving.getByRole('button', { name: 'structure.moveSubPointAfter Example (2)' }));

  expect(onMove.mock.calls).toEqual([
    [{ parentId: 'receiving', previous: 'first', next: 'second' }],
    [{ parentId: 'receiving', previous: 'second', next: 'long' }],
  ]);
});
