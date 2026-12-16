import React from 'react';

import MarkdownDisplay from '@/components/MarkdownDisplay';

import { MARKDOWN_SECTION_VARIANT_CLASSES, SECTION_TONE_CLASSES } from './constants';

import type { SermonSectionKey } from './types';
import type { Thought } from '@/models/models';
import type { PreachingThoughtsPart } from '@/utils/thoughtsForPreaching';

/** The plan's own heading look (`PlanMarkdownGlobalStyles`), so a point reads the same in both ways of preaching. */
const Heading = ({ section, level, children }: { section: SermonSectionKey; level: 2 | 3; children: React.ReactNode }) => (
  <div className={`markdown-content prose prose-sm max-w-none dark:prose-invert md:prose-base ${MARKDOWN_SECTION_VARIANT_CLASSES[section]}`}>
    {level === 2 ? <h2>{children}</h2> : <h3>{children}</h3>}
  </div>
);

/** Each thought apart from the next: at the pulpit the eye finds the next passage by the gap and the mark beside it. */
const Thoughts = ({ section, thoughts }: { section: SermonSectionKey; thoughts: readonly Thought[] }) => (
  <ul className="my-4 list-none space-y-5 p-0">
    {thoughts.map((thought) => (
      <li key={thought.id} className={`border-l-4 pl-4 ${SECTION_TONE_CLASSES[section].border}`}>
        <MarkdownDisplay content={thought.text} className="[&>:first-child]:mt-0 [&>:last-child]:mb-0" />
      </li>
    ))}
  </ul>
);

interface PreachingThoughtsBodyProps {
  section: SermonSectionKey;
  part: PreachingThoughtsPart;
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * ONE PART OF THE SERMON AS ITS THOUGHTS, where the plan's text stands when preaching by the plan. A point or a
 * sub-point without thoughts keeps its heading and says so: an unexplained gap at the pulpit reads as a loss.
 */
export default function PreachingThoughtsBody({ section, part, t }: PreachingThoughtsBodyProps) {
  const none = <p className="mb-5 mt-2 text-gray-500 dark:text-gray-400">{t('plan.noThoughts')}</p>;
  return (
    <div className="prose-scaled" data-testid={`preaching-thoughts-${section}`}>
      {part.points.map(({ point, entries }) => (
        <section key={point.id} aria-label={point.text}>
          <Heading section={section} level={2}>{point.text}</Heading>
          <div className="pl-4 sm:pl-6">
            {entries.length === 0 && none}
            {entries.map((entry) => entry.type === 'item'
              ? <Thoughts key={entry.item.id} section={section} thoughts={[entry.item]} />
              : (
                <div key={entry.subPoint.id}>
                  <Heading section={section} level={3}>{entry.subPoint.text}</Heading>
                  <div className="pl-6 sm:pl-12">{entry.items.length > 0 ? <Thoughts section={section} thoughts={entry.items} /> : none}</div>
                </div>
              ))}
          </div>
        </section>
      ))}
      {part.loose.length > 0 && (
        <>
          {part.points.length > 0 && <Heading section={section} level={2}>{t('plan.thoughtsWithoutPoint')}</Heading>}
          <div className={part.points.length > 0 ? 'pl-4 sm:pl-6' : ''}><Thoughts section={section} thoughts={part.loose} /></div>
        </>
      )}
      {part.points.length === 0 && part.loose.length === 0 && none}
    </div>
  );
}
