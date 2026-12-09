import { fireEvent, render, screen, within } from '@testing-library/react';

import MoveSketchDialog from '@/components/sermon/scratch/MoveSketchDialog';

import type { ScratchNote, SermonOutline } from '@/models/models';

jest.mock('@locales/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string, options?: { sketch?: string }) => options?.sketch ? `${key} ${options.sketch}` : key }),
}));

const outline: SermonOutline = {
  introduction: [{ id: 'intro', text: 'Welcome' }],
  main: [{ id: 'main', text: 'Grace', subPoints: [{ id: 'main-sub', text: 'A locked sub-point', position: 1 }] }],
  conclusion: [{ id: 'end', text: 'Closing', subPoints: [{ id: 'end-sub', text: 'Application', position: 1 }] }],
};

const longWords = 'The first sketch contains many words for the spoken label to shorten.';
const notes: ScratchNote[] = [
  { id: 'first', outlinePointId: 'intro', createdAt: '', text: longWords },
  { id: 'moving', outlinePointId: 'intro', createdAt: '', text: 'The moving sketch' },
  { id: 'last', outlinePointId: 'intro', createdAt: '', text: 'Last sketch' },
  { id: 'hidden', subPointId: 'main-sub', createdAt: '', text: 'Locked sketch' },
];

function open() {
  const onMove = jest.fn();
  const onClose = jest.fn();
  render(<MoveSketchDialog outline={outline} notes={notes} sketchId="moving" lockedPointIds={new Set(['main'])}
    onMove={onMove} onClose={onClose} />);
  return { dialog: within(screen.getByRole('dialog', { name: 'structure.moveSketchTitle' })), onMove, onClose };
}

it('labels the three sections, disables the current gap and passes the selected node and anchor', () => {
  const { dialog, onMove } = open();
  for (const section of ['introduction', 'mainPart', 'conclusion']) {
    expect(dialog.getByRole('heading', { name: `structure.${section}` })).toBeInTheDocument();
  }
  const welcome = within(dialog.getByRole('group', { name: 'Welcome' }));
  const current = welcome.getByRole('button', { name: `structure.moveSketchAfter ${longWords.slice(0, 57).trimEnd()}… structure.movePointHere` });
  expect(current).toBeDisabled();
  fireEvent.click(current);
  expect(onMove).not.toHaveBeenCalled();
  expect(dialog.queryByText(/The moving sketch/)).not.toBeInTheDocument();
  expect(welcome.getByRole('button', { name: 'structure.moveSketchAfter Last sketch' })).toBeEnabled();
  fireEvent.click(welcome.getByRole('button', { name: 'structure.movePointToStart' }));
  expect(onMove).toHaveBeenCalledWith({ place: { section: 'introduction', pointId: 'intro', subPointId: null }, beforeId: 'first' });

  const closing = within(dialog.getByRole('group', { name: 'Closing' }));
  expect(closing.getByRole('button', { name: 'structure.moveSubPointIntoPoint' })).toBeEnabled();
  const application = within(closing.getByRole('group', { name: 'Application' }));
  fireEvent.click(application.getByRole('button', { name: 'structure.moveSketchIntoSubPoint' }));
  expect(onMove).toHaveBeenLastCalledWith({ place: { section: 'conclusion', pointId: 'end', subPointId: 'end-sub' }, beforeId: undefined });
});

it('shows the lock message and offers no gap under a locked point or its sub-point, and closes on Escape', () => {
  const { dialog, onClose, onMove } = open();
  const locked = within(dialog.getByRole('group', { name: 'Grace' }));
  expect(locked.getByText('structure.moveSubPointLocked')).toBeInTheDocument();
  expect(locked.getByRole('group', { name: 'A locked sub-point' })).toBeInTheDocument();
  expect(locked.queryByRole('button')).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onMove).not.toHaveBeenCalled();
});

it('closes when the moving sketch disappears from the outline', () => {
  const props = { outline, sketchId: 'moving', lockedPointIds: new Set<string>(), onMove: jest.fn(), onClose: jest.fn() };
  const page = render(<MoveSketchDialog {...props} notes={notes} />);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  page.rerender(<MoveSketchDialog {...props} notes={notes.filter(note => note.id !== 'moving')} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(props.onClose).toHaveBeenCalledTimes(1);
  expect(props.onMove).not.toHaveBeenCalled();
});
