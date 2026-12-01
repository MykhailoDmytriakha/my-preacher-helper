import { fireEvent, render, screen } from '@testing-library/react';

import { PlaceCard } from '@/components/bible/PlaceCard';

const WORDS = 'These all died in faith, not having received the promises, but having seen them afar off.';

function renderCard(action?: React.ReactNode, words: string | null = WORDS) {
  const onOpen = jest.fn();
  render(
    <PlaceCard label="Heb 11:13-16" note={null} words={words} loadingWords="Loading the text…"
      openLabel="Open Heb 11:13-16" onOpen={onOpen} action={action} />,
  );
  return { onOpen };
}

describe('PlaceCard', () => {
  it('keeps the words out of the row its action stands in, so they run the card\'s whole width', () => {
    // A phone 368 px wide (the owner's folded Fold) had the verses wrapped in half the card: the pencil and the trash
    // stood as a column beside them (feedback 2026-12-01, «Текст обрезается справа»).
    renderCard(<span><button type="button">Edit</button><button type="button">Remove</button></span>);

    const words = screen.getByText(WORDS);
    const actionRow = screen.getByRole('button', { name: 'Edit' }).parentElement!.parentElement!;
    expect(actionRow).toContainElement(screen.getByRole('button', { name: 'Open Heb 11:13-16' }));
    expect(actionRow).not.toContainElement(words);
  });

  it('keeps the words out of the arrow\'s row when the card has no action', () => {
    renderCard();

    const opener = screen.getByRole('button', { name: 'Open Heb 11:13-16' });
    const labelRow = opener.parentElement!.parentElement!;
    expect(labelRow).not.toContainElement(screen.getByText(WORDS));
  });

  it('still opens the place from the card and says the text is on its way while it is', () => {
    const { onOpen } = renderCard(undefined, null);

    expect(screen.getByText('Loading the text…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Heb 11:13-16' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
