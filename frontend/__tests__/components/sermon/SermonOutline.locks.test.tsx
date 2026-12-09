import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import SermonOutline from '@/components/sermon/SermonOutline';
import { StructureWriterContext } from '@/components/sermon/structureWriter';

import type { StructureWriter } from '@/components/sermon/structureWriter';
import type { Sermon, Thought } from '@/models/models';
import '@testing-library/jest-dom';

// A lock pins the place (owner, 2026-12-06; `utils/outlineLocks`): on the sermon page's side outline a point whose
// thoughts are all locked is neither carried nor deleted. BUG-20261206-plan-editor-moves-locked-point named this
// surface as one that did not read the lock.
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/providers/ConnectionProvider', () => ({ useConnection: () => ({ isOnline: true }) }));

const thought = (id: string, outlinePointId: string, isLocked: boolean): Thought => ({ id, text: id, tags: [], date: '2026-12-07', outlinePointId, isLocked });
const sermon = {
  id: 'sermon', userId: 'owner', title: 'Sermon', verse: 'Ephesians 2:8', date: '2026-12-07',
  // «grace»: every thought locked. «faith»: one open thought. «works»: no thoughts.
  thoughts: [thought('t1', 'grace', true), thought('t2', 'grace', true), thought('t3', 'faith', true), thought('t4', 'faith', false)],
  outline: { introduction: [], conclusion: [], main: [{ id: 'grace', text: 'Grace' }, { id: 'faith', text: 'Faith' }, { id: 'works', text: 'Works' }] },
} as unknown as Sermon;

const updateSermonOutline = jest.fn(async () => null);
const writer = { updateSermonOutline, outlinePlacementVersion: () => ({ generation: 'g', observedRevision: 1 }) } as unknown as StructureWriter;
const show = () => render(<StructureWriterContext.Provider value={writer}><SermonOutline sermon={sermon} /></StructureWriterContext.Provider>);
const deleteButtonOf = (title: string) => screen.getByText(title).closest('li')!.querySelector<HTMLButtonElement>('button[aria-label="common.delete"]')!;

beforeEach(() => { jest.clearAllMocks(); });

const grip = (id: string) => screen.getByTestId(`point-grip-${id}`);

it('does not let a locked point be picked up, and leaves the unlocked ones free', () => {
  show();
  expect(grip('grace')).not.toHaveAttribute('data-gesture-ignore');
  expect(grip('grace').closest('[data-mover-item]')).toHaveAttribute('data-mover-held');
  expect(grip('faith')).toHaveAttribute('data-gesture-ignore');
  expect(grip('works')).toHaveAttribute('data-gesture-ignore');
});

it('offers no «Переместить…» for a locked point', () => {
  show();
  const moveOf = (title: string) => screen.getByText(title).closest('li')!.querySelector('button[aria-label="structure.movePoint"]');
  expect(moveOf('Grace')).toBeNull();
  expect(moveOf('Works')).not.toBeNull();
});

it('offers no deletion of a locked point and says why', () => {
  show();
  expect(deleteButtonOf('Grace')).toBeDisabled();
  expect(deleteButtonOf('Grace')).toHaveAttribute('title', 'structure.pointLocked');
  expect(deleteButtonOf('Faith')).toBeEnabled();
  fireEvent.click(deleteButtonOf('Grace'));
  expect(screen.queryByText('structure.deletePointConfirm')).not.toBeInTheDocument();
});
