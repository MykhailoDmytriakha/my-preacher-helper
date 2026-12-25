import { Fragment } from 'react';

import { marksOnWord, type MarkColor, type VerseMarks } from '@/utils/bibleMarks';
import { verseWords } from '@/utils/bibleText';

import { MARK_FILL_CLASS, MARK_RUN_CLASS, wordPaintClass } from './markPaint';

/** The colour shared by two neighbouring words paints the space between them too, as in the reader. */
function shared(a: ReturnType<typeof marksOnWord>, b: ReturnType<typeof marksOnWord>) {
  return { color: a.color && a.color === b.color ? a.color : null, pencil: a.pencil && a.pencil === b.pencil ? a.pencil : null };
}

/**
 * A verse with its marks, outside the reader — a sign's window, the list of recent places. Neighbouring words under one
 * marker colour are one band, each line of it rounded, as the reader draws them (the owner, 2026-11-02); the pencil's line
 * stays on its words and on the space it spans. `markedOnly` keeps the words from the first marked one to the last.
 */
export function PaintedVerse({ raw, marks, markedOnly = false }: { raw: string; marks: VerseMarks; markedOnly?: boolean }) {
  const all = verseWords(raw).split(/\s+/).filter(Boolean);
  const edges = markedOnly ? [...(marks.m ?? []), ...(marks.p ?? [])] : [];
  const first = edges.length ? Math.min(...edges.map(([from]) => from)) : 0;
  const words = all.slice(first, edges.length ? Math.max(...edges.map(([, to]) => to)) + 1 : undefined);
  const on = words.map((_, index) => marksOnWord(marks, first + index));
  const runs: { color: MarkColor | null; from: number; to: number }[] = [];
  on.forEach(({ color }, index) => {
    const last = runs[runs.length - 1];
    if (last && color !== null && last.color === color) last.to = index;
    else runs.push({ color, from: index, to: index });
  });
  const line = (index: number) => wordPaintClass({ color: null, pencil: shared(on[index], on[index + 1]).pencil });
  return (
    <>
      {runs.map(({ color, from, to }) => {
        const inside = words.slice(from, to + 1).map((word, offset) => (
          <span key={from + offset}>
            <span data-word="" className={wordPaintClass({ color: null, pencil: on[from + offset].pencil })}>{word}</span>
            {from + offset < to ? <span className={line(from + offset)}> </span> : null}
          </span>
        ));
        return (
          <Fragment key={from}>
            {color ? <span data-run="" className={`${MARK_FILL_CLASS[color]} ${MARK_RUN_CLASS}`}>{inside}</span> : inside}
            {to < words.length - 1 ? <span className={line(to)}> </span> : null}
          </Fragment>
        );
      })}
    </>
  );
}
