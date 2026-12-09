'use client';

import { Fragment, type ReactNode } from 'react';

import { SCRIPTURE_LINK_CLASSES, SCRIPTURE_LINK_MARK, useScriptureLinks, WrittenInMark } from '@/components/bible/ScriptureLinks';

import type { LinkedReference } from '@/utils/bibleLink';

interface ScriptureOpeningProps {
  /** The verse as the person wrote it. */
  text: string;
  /** Every place the verse names, in order (`verseReferences`); none when it names none. */
  places?: readonly LinkedReference[];
  /** Where the screen opens references nowhere (no `ScriptureLinks` around): the address into the Bible, and the place itself. */
  onOpen?: (href: string, place: LinkedReference) => void;
}

/**
 * A sermon's verse as words, every place it names a link: "Евр 9:27: "…";\n1Кор 15:53: "…"" opens
 * either passage the way every reference on the screen opens (`ScriptureLinks` — over the page, or over
 * a meeting), else through `onOpen`; the quotes between them stay words. Plain text when it names no
 * place or there is no way to open one. The sermon header, the plan header and the preaching view show
 * the verse through this one piece.
 */
export default function ScriptureOpening({ text, places = [], onOpen }: ScriptureOpeningProps) {
  const links = useScriptureLinks();
  if (places.length === 0 || (!links && !onOpen)) return <>{text}</>;
  const link = (place: LinkedReference) => (
    <>
      <button
        type="button"
        onClick={() => {
          if (links) links.onOpen(place.citationBible ? { ...place.reference, visitBible: place.citationBible } : place.reference);
          else onOpen?.(place.href, place);
        }}
        className={SCRIPTURE_LINK_CLASSES}
        {...{ [SCRIPTURE_LINK_MARK]: '' }}
      >
        {text.slice(place.start, place.end)}
      </button>
      {place.writtenIn ? <WrittenInMark bible={place.writtenIn} /> : null}
    </>
  );
  const parts: ReactNode[] = [];
  let at = 0;
  for (const place of places) {
    if (place.start > at) parts.push(<Fragment key={`text-${at}`}>{text.slice(at, place.start)}</Fragment>);
    parts.push(<Fragment key={place.start}>{link(place)}</Fragment>);
    at = place.end;
  }
  if (at < text.length) parts.push(<Fragment key={`text-${at}`}>{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}
