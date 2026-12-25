import { render, screen } from '@testing-library/react';

import { CommentPlacePanel, type useCommentPlace } from '@/components/CommentPlaceMove';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const here = { id: 'r', bible: 'kjv' as const, book: 'Romans', chapter: 16, fromVerse: 23, toVerse: 25 };
const list = { bible: 'kjv', locale: 'en', at: { book: 'Romans', chapter: 16, verse: 23 }, home: { book: 'Romans', chapter: 16, verse: 23 }, text: null, taken: () => false, onPick: jest.fn(), onHide: jest.fn() };
const ruler = { bible: 'kjv', book: 'Romans', count: 3, marked: () => false, passage: { chapter: 16, fromVerse: 23, toChapter: 16, toVerse: 25 }, onPull: jest.fn(), onChange: jest.fn() };
const where = { here, moved: null, movable: true, open: true, list, ruler, context: '', homeLabel: () => '', putBack: jest.fn(), moveTo: jest.fn() } as unknown as ReturnType<typeof useCommentPlace>;

describe('the place of a comment whose verses are not chosen again here', () => {
  it('says why where «Выбрать в тексте» would stand', () => {
    render(<CommentPlacePanel where={where} place="" onChooseVerses={jest.fn()} versesRefusal={() => 'comment.verses.notOneRun'} />);
    expect(screen.queryByTestId('comment-choose-verses')).toBeNull();
    expect(screen.getByTestId('comment-verses-why').textContent).toBe('comment.verses.notOneRun');
  });

  it('offers the button and says nothing where they can be chosen', () => {
    render(<CommentPlacePanel where={where} place="" onChooseVerses={jest.fn()} versesRefusal={() => null} />);
    expect(screen.getByTestId('comment-choose-verses')).toBeTruthy();
    expect(screen.queryByTestId('comment-verses-why')).toBeNull();
  });
});
