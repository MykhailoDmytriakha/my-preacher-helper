'use client';

import { PlusIcon } from '@heroicons/react/24/outline';
import React, { useCallback, useRef, useState } from 'react';

import { BuiltSermonsList } from '@/components/sermon/BuiltSermonsList';
import { BuiltSermonsMenu, SERMON_OPENER_ATTRIBUTE } from '@/components/sermon/BuiltSermonsMenu';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useSermonsBuiltOnNote } from '@/hooks/useSermonNoteLinks';
import { listReadState } from '@/utils/listReadState';
import { NOTE_TO_SERMON_COLORS } from '@/utils/themeColors';
import { TOUCH_AREA } from '@/utils/touchTarget';
import { useTranslation } from '@locales/useTranslation';

import CreateSermonFromNoteModal from './CreateSermonFromNoteModal';

import type { ScriptureReference } from '@/models/models';

/**
 * THE OTHER DIRECTION, ON THE NOTE'S OWN PAGE: what was preached out of this — and the
 * door to preach something new out of it.
 *
 * Nothing here is stored on the note — the list is derived from the sermons that name it, so
 * it cannot fall out of step with what the sermon screen shows.
 *
 * Where it stands (the owner, 2026-11-30, board «Проповеди из заметки — наверх», variant C): at the bottom of a long
 * side panel it was out of sight, so it is the panel's FIRST section on a wide screen, and a capsule in the note's
 * header where there is no panel — the arrangement the analysis page in the Bible already has. The door is a «+» in
 * the section's heading, shown with a mouse while the pointer is over the section (the owner's rule of 26.11) and
 * always on touch; while no sermon is built on the note the section is one quiet grey line with its «+», so an empty
 * section does not call out.
 *
 * The new sermon's dialog belongs to the PAGE (`useCreateSermonFromNote`), not to the section or the capsule: which of
 * them is drawn changes with the width — a phone turned on its side moves the capsule into another header — and a
 * dialog inside them would close with the half-typed title and a paid cut (Codex review, 2026-11-30).
 *
 * Rows carry the SERMONS accent (blue) rather than the studies green: the colour says where
 * the click goes. The name owns the row — full column width, up to two lines — because a
 * name sharing its line with a date had 142px left and was cut at seventeen characters,
 * which turned two different sermons into two identical-looking rows. Verse and date step
 * down to a quieter second line, where they identify the row without competing for it.
 */
/** What the new sermon's dialog takes from the note. */
interface NoteFacts {
  noteId: string | undefined;
  noteTitle?: string;
  scriptureRefs?: ScriptureReference[];
  /** The note's text, measured locally to say how many scratch notes to expect. */
  noteContent?: string;
}

/**
 * The dialog of a new sermon from the note, held by the page: `open` takes the button that opened it, for the focus to
 * go back to; `dialog` is rendered once, where no change of width unmounts it. A phone turned on its side while the
 * dialog was open has replaced that button (Codex review, round 2): the focus then goes to the door drawn now.
 */
export function useCreateSermonFromNote({ noteId, noteTitle = '', scriptureRefs = [], noteContent = '' }: NoteFacts) {
  const [creating, setCreating] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback((element: HTMLElement | null) => {
    opener.current = element;
    setCreating(true);
  }, []);
  const dialog = creating && noteId ? (
    <CreateSermonFromNoteModal
      noteId={noteId}
      noteTitle={noteTitle}
      scriptureRefs={scriptureRefs}
      noteContent={noteContent}
      onClose={() => {
        setCreating(false);
        if (opener.current?.isConnected) return;
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[${SERMON_OPENER_ATTRIBUTE}]`)?.focus({ preventScroll: true }));
      }}
      returnFocusTo={opener}
    />
  ) : null;
  return { open, dialog };
}

interface SermonsBuiltOnNoteProps {
  noteId: string | undefined;
  /**
   * The note has edits the server has not confirmed (typing, or a save in flight). The
   * cut reads the STORED note, so opening the door now would cut a version the person is
   * no longer looking at; the door waits, and says why.
   */
  noteBusy?: boolean;
  /** Opens the page's new-sermon dialog (`useCreateSermonFromNote`). */
  onCreate: (opener: HTMLElement | null) => void;
}

/** The sermons named by the note and the words around them — one source for both of the section's looks. */
function useNoteSermons(noteId: string | undefined, noteBusy: boolean) {
  const { t } = useTranslation();
  const source = useSermonsBuiltOnNote(noteId);
  return {
    sermons: source.sermons,
    readState: listReadState(source),
    labels: {
      title: t('studiesWorkspace.builtSermons.title'),
      empty: t('studiesWorkspace.builtSermons.empty'),
      create: t('studiesWorkspace.builtSermons.create'),
      busy: noteBusy ? t('studiesWorkspace.builtSermons.createDisabledUnsaved') : undefined,
      openLabel: (title: string) => t('studiesWorkspace.builtSermons.openSermon', { title }),
    },
  };
}

/** The section in the note's side panel: heading with its «+», then the sermons. */
const SermonsBuiltOnNote: React.FC<SermonsBuiltOnNoteProps> = ({ noteId, noteBusy = false, onCreate }) => {
  const { sermons, readState, labels } = useNoteSermons(noteId, noteBusy);

  if (!noteId) return null;

  const hasSermons = sermons.length > 0;
  return (
    <BuiltSermonsList
      testId="sermons-built-on-note"
      title={labels.title}
      sermons={sermons}
      readState={readState}
      empty={labels.empty}
      openLabel={labels.openLabel}
      quietWhenEmpty
      // The whole section is the hover host; with nothing listed the «+» is all there is, so it waits for nobody.
      className={hoverActions.row}
      headingAction={(
        <span className={`shrink-0 ${hasSermons ? hoverActions.actions : ''}`} data-testid="create-sermon-from-note-slot">
          <button
            type="button"
            onClick={(event) => onCreate(event.currentTarget)}
            disabled={Boolean(labels.busy)}
            aria-label={labels.create}
            title={labels.busy ?? labels.create}
            data-testid="create-sermon-from-note"
            {...{ [SERMON_OPENER_ATTRIBUTE]: '' }}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${TOUCH_AREA.compact} ${NOTE_TO_SERMON_COLORS.headingAdd}`}
          >
            <PlusIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      )}
    />
  );
};

/**
 * The same sermons as one capsule in the note's header, where the page has no side panel: «Проповедь +» while there
 * are none, «Проповеди · 3» opening their list once there are. On a phone the capsule stands at the end of the title
 * line — the controls line above has no room — and shows the book and the number.
 */
export function SermonsBuiltOnNoteMenu({ noteId, noteBusy = false, onCreate, compact = false, align = 'left' }: SermonsBuiltOnNoteProps & { compact?: boolean; align?: 'left' | 'right' }) {
  const { t } = useTranslation();
  const { sermons, readState, labels } = useNoteSermons(noteId, noteBusy);

  if (!noteId) return null;

  return (
    <BuiltSermonsMenu
      testId="sermons-built-on-note-menu"
      sermons={sermons}
      readState={readState}
      title={labels.title}
      empty={labels.empty}
      openLabel={labels.openLabel}
      listLabel={(count) => t('studiesWorkspace.builtSermons.openList', { count })}
      newWord={t('studiesWorkspace.builtSermons.new')}
      createLabel={labels.create}
      onCreate={onCreate}
      createDisabledReason={labels.busy}
      compact={compact}
      align={align}
    />
  );
}

export default SermonsBuiltOnNote;
