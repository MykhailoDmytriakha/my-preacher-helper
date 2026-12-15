import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import { useState } from 'react';

import { SermonScripturePicker } from '@/components/sermon/SermonScripturePicker';
import { fetchBookText } from '@/utils/bibleText';

import type { BibleSearchPlace } from '@/utils/bibleSearch/place';

/*
 * «Сменить место» under a sermon's verse (the owner's board, 2026-12-14): after a place was put in, the button reopens its
 * chapter with the place chosen — but only while the field holds exactly what was put in, only for a place inside one
 * chapter, and only in the Bible it was read in (Codex review, 2026-12-14: a run over chapters lost its end, another Bible
 * numbers its verses its own way).
 */
const navigatorProps: Array<{ startPlace: unknown; bible: string }> = [];
jest.mock('@/components/bible/BiblePicker', () => ({
  BookNavigator: (props: { onOpen: (book: string, place: BibleSearchPlace) => void; startPlace: unknown; bible: string }) => {
    navigatorProps.push(props);
    return <>
      <button type="button" onClick={() => props.onOpen('Proverbs', { chapter: 21, verse: 13, toVerse: 14 })}>Put Proverbs 21:13-14</button>
      <button type="button" onClick={() => props.onOpen('Proverbs', { chapter: 21, verse: 1, toChapter: 22 })}>Put Proverbs 21-22</button>
    </>;
  },
}));
jest.mock('@/utils/bibleText', () => ({ ...jest.requireActual('@/utils/bibleText'), fetchBookText: jest.fn() }));

const proverbs = JSON.parse(readFileSync(path.join(process.cwd(), 'public/bible-text/kjv/v1/proverbs.json'), 'utf8'));

function Field() {
  const [verse, setVerse] = useState('');
  return (
    <>
      <textarea aria-label="verse" value={verse} onChange={(event) => setVerse(event.target.value)} />
      <SermonScripturePicker disabled={false} current={verse} onPick={setVerse} />
    </>
  );
}

const putIn = async (button: string) => {
  fireEvent.click(screen.getByRole('button', { name: /addSermon\.(chooseFromBible|changePlace)/ }));
  fireEvent.click(screen.getByRole('button', { name: button }));
  await waitFor(() => expect(screen.getByLabelText('verse')).not.toHaveValue(''));
};

beforeEach(() => {
  navigatorProps.length = 0;
  window.localStorage.removeItem('bible:translation');
  jest.mocked(fetchBookText).mockResolvedValue(proverbs);
});

it('reopens the chapter on the place put in, while the field still holds it', async () => {
  render(<Field />);
  await putIn('Put Proverbs 21:13-14');
  expect(screen.getByRole('button', { name: 'addSermon.changePlace' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'addSermon.changePlace' }));
  expect(navigatorProps.at(-1)?.startPlace).toEqual({ bookId: 'Proverbs', place: { chapter: 21, verse: 13, toVerse: 14 } });
});

it('chooses anew once the field is typed over', async () => {
  render(<Field />);
  await putIn('Put Proverbs 21:13-14');
  fireEvent.change(screen.getByLabelText('verse'), { target: { value: 'my own words' } });
  expect(screen.getByRole('button', { name: 'addSermon.chooseFromBible' })).toBeInTheDocument();
});

it('does not offer to change a run over chapters: no one chapter shows it', async () => {
  render(<Field />);
  await putIn('Put Proverbs 21-22');
  expect(screen.getByRole('button', { name: 'addSermon.chooseFromBible' })).toBeInTheDocument();
});

it('does not reopen a place in another Bible than the one it was read in', async () => {
  render(<Field />);
  await putIn('Put Proverbs 21:13-14');
  expect(navigatorProps.at(-1)?.bible).toBe('kjv');
  // Another tab chose another Bible: the press reads it, and the window opens there afresh, not on old numbers.
  act(() => { window.localStorage.setItem('bible:translation', 'rst'); });
  fireEvent.click(screen.getByRole('button', { name: /addSermon\.(chooseFromBible|changePlace)/ }));
  expect(navigatorProps.at(-1)).toMatchObject({ bible: 'rst', startPlace: null });
});
