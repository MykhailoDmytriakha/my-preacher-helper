'use client';

import { RectangleStackIcon } from '@heroicons/react/24/outline';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';

import { noteScreenHref } from '@/components/bible/analysis/analysisAddress';
import { USAGE_KIND_LOOK } from '@/components/bible/usageKinds';
import { useSourceNotes } from '@/hooks/useSermonNoteLinks';
import { resolveAppLocale } from '@/utils/appLocale';
import { buildChipClasses } from '@/utils/chipClasses';
import { getNavItemTheme } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import type { Sermon } from '@/models/models';

/**
 * "BUILT ON THIS NOTE" — one chip per source note, and each one is the way in.
 *
 * It sits in the identity row of the sermon header, beside the series badge, because that row
 * is where the app already answers "what is this sermon part of". Two deliberate differences
 * from the series badge keep the row readable rather than competitive: the series pill is
 * FILLED with the series' own colour (membership — a strong fact), while this one is a tinted
 * outline in the STUDIES accent (provenance — a quieter one), and it carries the studies icon
 * so the destination is recognisable before the text is read.
 *
 * An analysis is not a note to the person (the owner, 31.10: «это не заметка… значок должен быть разбора»): its chip
 * carries the analysis's own violet and sign, as on the Bible's text, and leads to its structure in the Bible
 * (`noteScreenHref`), the way back returning here.
 *
 * Nothing is rendered when there is no link: an empty placeholder would occupy the calmest
 * part of a screen people open to preach from. The way to ADD a link lives in the sermon's
 * own actions menu, exactly where "add to series" already lives.
 */
interface SourceNoteChipsProps {
  sermon: Sermon;
  /**
   * Open the note in a NEW tab. Off by default, because on the sermon screen there is nothing
   * to lose by navigating. The plan editor is the exception: it holds unsaved cells, and
   * walking out of it to read the study would cost the person the text they were typing.
   */
  openInNewTab?: boolean;
  /**
   * The sermon card's form: no «На основе» prefix (the owner, 09.12: «там вот это на основе мне не
   * понравилось» — the studies icon already says it), a narrower chip, and raised above the card's
   * whole-card link so a tap on it opens the note, not the sermon.
   */
  compact?: boolean;
}

const SourceNoteChips: React.FC<SourceNoteChipsProps> = ({ sermon, openInNewTab = false, compact = false }) => {
  const { t, language } = useTranslation();
  const pathname = usePathname();
  const locale = resolveAppLocale(language);
  const { notes } = useSourceNotes(sermon);

  if (notes.length === 0) return null;

  const theme = getNavItemTheme('studies');
  const analysisLook = USAGE_KIND_LOOK.analysis;

  return (
    <>
      {notes.map((note, index) => {
        const title = note.title?.trim() || t('studiesWorkspace.untitled');
        const analysis = note.type === 'analysis';
        return (
          <Link
            key={note.id}
            href={noteScreenHref(note, { locale, from: pathname || `/sermons/${sermon.id}` })}
            target={openInNewTab ? '_blank' : undefined}
            rel={openInNewTab ? 'noopener noreferrer' : undefined}
            data-testid="source-note-chip"
            data-kind={analysis ? 'analysis' : 'note'}
            title={t(analysis ? 'sermon.sourceNotes.analysisChipTitle' : 'sermon.sourceNotes.chipTitle', { title })}
            aria-label={t(analysis ? 'sermon.sourceNotes.openAnalysis' : 'sermon.sourceNotes.openNote', { title })}
            className={`${buildChipClasses({ tone: 'custom', size: 'sm' })} ${compact ? 'relative z-10 min-h-8 max-w-[12rem]' : 'max-w-[15rem]'} gap-1.5 whitespace-nowrap border transition-colors ${analysis ? `${analysisLook.badge.capsule} hover:brightness-95` : theme.pill}`}
          >
            {analysis ? (
              <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${analysisLook.badge.circle}`}>
                <analysisLook.Icon className="h-2.5 w-2.5 text-white" aria-hidden="true" />
              </span>
            ) : (
              <RectangleStackIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            {/* The prefix is said ONCE, on the first chip. Seen live with two notes linked, "На
                основе" repeated on every chip and the row started reading as a stutter; the
                studies icon already says what the rest of them are. It also must never wrap —
                broken over two lines it made the chip taller than the badge beside it, so a long
                TITLE truncates instead. The accessible name below still names both, for every
                chip, because a screen reader has no row to look along. */}
            {index === 0 && !compact && (
              <span className="shrink-0 font-normal opacity-70">{t('sermon.sourceNotes.label')}</span>
            )}
            <span className="truncate">{title}</span>
          </Link>
        );
      })}
    </>
  );
};

export default SourceNoteChips;
