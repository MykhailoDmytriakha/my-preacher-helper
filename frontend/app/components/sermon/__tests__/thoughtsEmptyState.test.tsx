import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import ThoughtsEmptyState from '@/components/sermon/ThoughtsEmptyState';

/**
 * AN EMPTY STATE DESCRIBES THE WORK, NOT THE FIELD.
 *
 * The line this replaced said "Нет мыслей для этой проповеди" on a sermon that had a linked
 * study and twenty-two atoms cut from it — a true statement about an empty array and a false
 * one about the sermon. So notes still to sort are counted, with the way into the mode where they
 * live, and a sermon with nothing anywhere is greeted with an invitation rather than a warning.
 */
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'ru' } }),
}));

describe('nothing anywhere', () => {
  it('invites the first recording instead of reporting an empty list', () => {
    render(<ThoughtsEmptyState scratchCount={0} placedCount={0} />);

    expect(screen.getByTestId('thoughts-empty-plain')).toBeInTheDocument();
    expect(screen.getByText('sermon.materialEmpty.plain')).toBeInTheDocument();
  });
});

describe('a sermon begun with scratch notes', () => {
  it.each([
    [4, 0, 'sermon.materialEmpty.atomsBandNoNote4sermon.materialEmpty.sortAtoms'],
    [6, 4, 'sermon.materialEmpty.atomsPlaced4 / 6sermon.materialEmpty.sortAtoms'],
    [6, 6, 'sermon.materialEmpty.atomsPlaced6sermon.materialEmpty.openAtoms'],
  ])('says of %i notes, %i of them placed, what is done and where to go', (scratchCount, placedCount, words) => {
    render(<ThoughtsEmptyState scratchCount={scratchCount} placedCount={placedCount} onOpenScratch={jest.fn()} />);

    expect(screen.getByTestId('thoughts-empty-atoms')).toHaveTextContent(words);
  });

  it('offers the way into the room where they are sorted', () => {
    const onOpenScratch = jest.fn();
    render(<ThoughtsEmptyState scratchCount={1} placedCount={0} onOpenScratch={onOpenScratch} />);

    fireEvent.click(screen.getByTestId('thoughts-empty-sort'));

    expect(onOpenScratch).toHaveBeenCalledTimes(1);
  });
});
