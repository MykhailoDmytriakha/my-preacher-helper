import React, { Fragment, useMemo } from 'react';

import { ScriptureText } from '@/components/bible/ScriptureLinks';
import { comparePlanTexts, type ComparisonLine, type PlanWords } from '@/utils/planComparison';

import { PlanPartName } from './PlanPartNames';

/** One colour for the line that goes and one for the line that comes, in both themes; the changed words are stronger. */
const LOOKS = {
  '-': { Line: 'del', sign: '−', row: 'bg-rose-50 dark:bg-rose-500/[0.12]', word: 'bg-rose-200 dark:bg-rose-500/[0.34]', ink: 'text-rose-700 dark:text-rose-300' },
  '+': { Line: 'ins', sign: '+', row: 'bg-green-50 dark:bg-green-500/[0.11]', word: 'bg-green-200 dark:bg-green-500/30', ink: 'text-green-800 dark:text-green-300' },
} as const;

/** How much further in a line inside another line stands. */
const INDENT_REM = 1.25;

/** What the two colours mean, for the caption over a comparison. */
export function PlanComparisonLegend({ goes, comes }: { goes: string; comes: string }) {
  return <span className="inline-flex items-center gap-3">
    {([['-', goes], ['+', comes]] as const).map(([op, label]) => <span key={op} className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${LOOKS[op].word}`} />{label}
    </span>)}
  </span>;
}

/** How many lines go and how many come, as GitHub counts a change: said beside a text whose comparison is not open. */
export function PlanChangeCount({ goes, comes }: { goes: number; comes: number }) {
  return <span className="inline-flex gap-1 text-[13px] font-semibold tabular-nums">
    {([['-', goes], ['+', comes]] as const).map(([op, lines]) => lines > 0 && <span key={op} className={LOOKS[op].ink}>{`${LOOKS[op].sign}${lines} `}</span>)}
  </span>;
}

function Words({ words, changedClass, bold, slanted }: { words: readonly PlanWords[]; changedClass?: string; bold: boolean; slanted: boolean }) {
  return <>{words.map(({ text, strong, slanted: leaning, changed }, index) => {
    const Look = strong && !bold ? 'strong' : leaning && !slanted ? 'em' : Fragment;
    const said = <Look><ScriptureText text={text} /></Look>;
    return changed && changedClass ? <span key={index} className={`rounded-[3px] px-px ${changedClass}`}>{said}</span> : <Fragment key={index}>{said}</Fragment>;
  })}</>;
}

function Row({ line }: { line: ComparisonLine }) {
  const { op, kind, number, part, words, under } = line;
  const look = op === ' ' ? undefined : LOOKS[op];
  const Line = look?.Line ?? 'div';
  const bold = kind === 'heading' || kind === 'step';
  const Said = kind === 'verse' ? 'em' : bold ? 'strong' : 'span';
  return (
    <Line className={`-mx-2 flex gap-2 px-2 py-1 no-underline ${look?.row ?? ''} ${kind === 'part' ? 'mt-2' : ''}`}>
      <span aria-hidden="true" className={`w-3 shrink-0 select-none text-center font-semibold ${look?.ink ?? ''}`}>{look?.sign}</span>
      {part ? <PlanPartName part={part}>{line.text}</PlanPartName>
        // A line inside another stands further in: where a line moved, the indent is all that changed.
        : <Said className="min-w-0 flex-1 break-words" style={under ? { paddingInlineStart: `${under * INDENT_REM}rem` } : undefined}>
          {number !== undefined && `${number}. `}
          <Words words={words} changedClass={look?.word} bold={bold} slanted={kind === 'verse'} />
        </Said>}
    </Line>
  );
}

/**
 * One text over another, top to bottom, the way GitHub shows a change (the owner's choice, 2026-12-21, variant 2): the
 * line that goes stands on red over the line that comes on green, and what stays is plain.
 */
export function PlanComparison({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => comparePlanTexts(before, after), [before, after]);
  return <div className="text-sm leading-[22px] text-gray-900 dark:text-gray-100 md:text-base md:leading-6">
    {lines.map((line, index) => <Row key={index} line={line} />)}
  </div>;
}
