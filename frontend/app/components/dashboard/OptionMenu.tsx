"use client";

import { useState, useEffect, useRef, useCallback, type ReactNode, type RefObject } from "react";

import { EnginePreachDateModal } from '@/components/calendar/EnginePreachDateModal';
import { SeriesMembershipDialog } from '@/components/series/SeriesMembershipDialog';
import { EngineEditSermonModal } from '@/components/sermon/EngineEditSermonModal';
import hoverActions from '@/components/ui/HoverActions.module.css';
import { useDocumentActions } from '@/data-engine/react.client';
import { useConfirm } from '@/hooks/useConfirm';
import {
  applySourceNoteLinkPatch,
  useSourceNoteLink,
  type SourceNoteOpeningContext,
} from "@/hooks/useSermonNoteLinks";
import { PreachDate, Sermon, Series } from "@/models/models";
import { getEffectiveIsPreached } from "@/utils/preachDateStatus";
import { getSeriesForRef } from "@/utils/seriesMembership";
import { DotsVerticalIcon } from "@components/Icons";
import SourceNotePickerModal from "@components/sermon/SourceNotePickerModal";
import { useTranslation } from "@locales/useTranslation";

import type { PreachDateAction } from '@/components/calendar/preachDateForm';

import "@locales/i18n";

interface OptionMenuProps {
  sermon: Sermon;
  onDelete?: (sermonId: string) => void;
  onUpdate?: (updatedSermon: Sermon) => void;
  /** When provided, the menu also offers series actions (add / move / remove). */
  series?: Series[];
  /** A repeated card reveals its own closed menu with the shared action style. */
  revealOnCardHover?: boolean;
  /**
   * A PLANNED DAY THAT PASSED UNMARKED (the sermon card). The trigger carries a red dot and stays in
   * sight even where the card hides its actions until pointed at, and the menu asks about THAT day
   * first: «Yes» marks it preached, «It didn't happen» opens it to move or remove — never a guess at
   * which day, because without its id the window would pick the next planned one.
   */
  missedDate?: PreachDate | null;
  /** The missed day in words, «Воскресенье, 6 декабря». */
  missedDateLabel?: string;
  /** Quiet facts at the top of the menu — what the card no longer shows (created, updated, thoughts, days). */
  facts?: { key: string; icon: ReactNode; label: string; value: string }[];
  /** Items the card adds before «Delete», after a rule — the card's export. */
  extraItems?: { key: string; label: string; onSelect: () => void; disabled?: boolean; title?: string }[];
  /**
   * Open from outside: the card's day opens this same menu (the owner, 10.12: a tap on the red day
   * opened the sermon, «должно было быть открыться это самое» — the question). Left out, the menu
   * keeps its own state, as on the sermon page.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Opened by a key from outside: move focus to the first item, as a menu button does. */
  focusFirstItem?: boolean;
  /** Where Escape returns focus when the menu was opened from outside (the card's day). */
  returnFocusTo?: RefObject<HTMLElement | null>;
}


export default function OptionMenu({
  sermon,
  onDelete,
  onUpdate,
  series,
  revealOnCardHover = false,
  missedDate = null,
  missedDateLabel = '',
  facts,
  extraItems,
  open: openFromOutside,
  onOpenChange,
  focusFirstItem = false,
  returnFocusTo,
}: OptionMenuProps) {
  const { t } = useTranslation();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openFromOutside ?? ownOpen;
  const setOpen = useCallback((next: boolean) => {
    if (openFromOutside === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  }, [openFromOutside, onOpenChange]);
  const [engineDateAction, setEngineDateAction] = useState<PreachDateAction | null>(null);
  const documentActions = useDocumentActions();
  const [showEditModal, setShowEditModal] = useState(false);
  const [showSourceNotePicker, setShowSourceNotePicker] = useState(false);
  /**
   * WHAT THE PICKER OPENED WITH — frozen here, on purpose.
   *
   * The dialog keeps its checkboxes for as long as it is open while this component keeps
   * re-rendering with a fresher sermon. Reading the revision and the previous list at SAVE time
   * would pair an old selection with a new proof of freshness, and the guard would let that old
   * selection overwrite whatever another device stored meanwhile. So both halves are captured
   * together, at the moment the dialog opens, and travel together.
   */
  const [sourceNoteOpening, setSourceNoteOpening] = useState<SourceNoteOpeningContext | null>(null);
  /**
   * THE COPY THIS MENU WAS GIVEN — the one to merge a link patch into.
   *
   * Whoever renders this menu passes the copy their screen owns: the full document on the sermon
   * page, the list entity on the dashboard. Applying the patch here means the writer never has to
   * choose between two copies of a sermon — a choice that cost three review rounds, because the
   * list copy deliberately omits parts of the document while the detail copy holds edits the list
   * has never seen.
   */
  const sermonRef = useRef(sermon);
  useEffect(() => {
    sermonRef.current = sermon;
  }, [sermon]);
  const { saving: savingSourceNotes, openSourceNotes, setSourceNotes } = useSourceNoteLink(sermon, (patch) => {
    const own = sermonRef.current;
    if (!own || own.id !== patch.sermonId) return;
    onUpdate?.(applySourceNoteLinkPatch(own, patch));
  });
  const [showSeriesSelector, setShowSeriesSelector] = useState(false);
  const [seriesSelectorMode, setSeriesSelectorMode] = useState<'add' | 'change' | 'remove'>('add');
  const effectiveIsPreached = getEffectiveIsPreached(sermon);
  const menuRef = useRef<HTMLDivElement>(null);
  /** Where keyboard focus returns after a dialog opened from this menu closes. */
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The app's own "are you sure?" window — the browser's box looked foreign on an iPhone.
  const { confirm, confirmDialog } = useConfirm();

  // Which series this sermon is in — DERIVED from the loaded list (series.items
  // is the sole truth). Only meaningful when a `series` list is passed in.
  const currentSeries = getSeriesForRef(sermon.id, series);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    // Escape closes the menu wherever focus is: opened from the card's day, focus stays on the day.
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      returnFocusTo?.current?.focus();
    };
    // Capture: a press elsewhere closes this menu even when that control stops its own click from bubbling
    // (another card's day, its «⋯») — otherwise two menus stay open over each other.
    document.addEventListener("click", handleClickOutside, true);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("click", handleClickOutside, true);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open, setOpen, returnFocusTo]);

  useEffect(() => {
    if (!open || !focusFirstItem) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, [open, focusFirstItem]);

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!open) e.currentTarget.focus({ preventScroll: true });
    setOpen(!open);
  };

  const handleDelete = async (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    const confirmed = await confirm({
      title: { key: 'optionMenu.deleteConfirm' },
      confirmText: { key: 'common.delete' },
    });
    if (!confirmed) return;

    // A deletion is one engine action: the collection keeps the row as pending until the
    // tombstone is confirmed, on every screen that lists it.
    try {
      await documentActions.remove({ collection: 'sermons', id: sermon.id });
      if (onDelete) onDelete(sermon.id);
    } catch (error) {
      console.error("Error deleting sermon:", error);
      alert(t('optionMenu.deleteError'));
    }
    setOpen(false);
  };

  const handleEdit = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    setShowEditModal(true);
    setOpen(false);
  };

  const handleCloseEditModal = () => {
    setShowEditModal(false);
  };

  const closeMenu = () => {
    setOpen(false);
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent) => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    triggerRef.current?.focus();
  };

  /** The missed day's answer goes through the same date window as every other preach-date change. */
  const answerMissedDate = (kind: 'mark' | 'edit') => (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!missedDate) return;
    setEngineDateAction({ kind, dateId: missedDate.id });
    closeMenu();
  };

  const handleTogglePreached = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    setEngineDateAction({ kind: effectiveIsPreached ? 'unmark' : 'mark' });
    closeMenu();
  };

  // Series actions — only surfaced when a `series` list is passed (e.g. the sermon page).
  const handleAddToSeries = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    setSeriesSelectorMode('add');
    setShowSeriesSelector(true);
    closeMenu();
  };

  const handleChangeSeries = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    setSeriesSelectorMode('change');
    setShowSeriesSelector(true);
    closeMenu();
  };

  /** Which study notes this sermon was built on — the same "link a thing" shape as series. */
  const handleEditSourceNotes = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    closeMenu();
    void openSourceNotes().then(opening => {
      if (!opening) return;
      setSourceNoteOpening(opening);
      setShowSourceNotePicker(true);
    });
  };

  const handleRemoveFromSeries = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currentSeries) return;
    setSeriesSelectorMode('remove');
    setShowSeriesSelector(true);
    closeMenu();
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        ref={triggerRef}
        onClick={handleToggle}
        onKeyDown={handleMenuKeyDown}
        className={`relative flex h-9 w-9 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors duration-200 ${revealOnCardHover && !open && !missedDate ? hoverActions.actions : ''}`}
        aria-label={missedDate ? t('optionMenu.missedDayTrigger', { day: missedDateLabel }) : t('optionMenu.options')}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <DotsVerticalIcon className="w-5 h-5" />
        {missedDate && (
          <span
            data-testid="missed-day-dot"
            aria-hidden="true"
            className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-gray-800"
          />
        )}
      </button>

      {open && (
        <div className={`absolute right-0 mt-1 ${facts || missedDate || extraItems ? 'w-72 max-w-[calc(100vw-2rem)]' : 'w-48'} rounded-xl bg-white py-0.5 shadow-2xl ring-1 ring-gray-900/15 dark:bg-gray-700 dark:ring-white/15 dark:shadow-black/60 z-50`}>
          <div className="py-1" role="menu" aria-orientation="vertical" aria-label={t('optionMenu.options')} onKeyDown={handleMenuKeyDown}>
            {missedDate && (
              <div className="border-b border-gray-200 px-4 pb-3 pt-2 dark:border-gray-600" data-testid="missed-day-question">
                <p className="text-xs text-gray-500 dark:text-gray-300">{missedDateLabel}</p>
                <p className="mb-2 text-sm font-semibold text-gray-900 dark:text-gray-100">{t('optionMenu.wasItPreached')}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={answerMissedDate('mark')}
                    className="min-h-10 flex-1 whitespace-nowrap rounded-md bg-green-600 px-3 text-sm font-semibold text-white hover:bg-green-700"
                  >
                    {t('optionMenu.yesPreached')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={answerMissedDate('edit')}
                    className="min-h-10 whitespace-nowrap rounded-md border border-gray-300 px-3 text-sm text-gray-700 hover:bg-gray-100 dark:border-gray-500 dark:text-gray-100 dark:hover:bg-gray-600"
                  >
                    {t('optionMenu.notPreached')}
                  </button>
                </div>
              </div>
            )}
            {facts && facts.length > 0 && (
              <dl className="flex flex-col gap-1 border-b border-gray-200 px-4 pb-2 pt-1.5 text-xs dark:border-gray-600" data-testid="sermon-facts">
                {facts.map((fact) => (
                  <div key={fact.key} className="flex items-center gap-2 text-gray-500 dark:text-gray-300">
                    <span className="inline-flex shrink-0" aria-hidden="true">{fact.icon}</span>
                    <dt>{fact.label}</dt>
                    <dd className="ml-auto tabular-nums text-gray-700 dark:text-gray-50">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <button
              onClick={handleEdit}
              className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
              role="menuitem"
                  >
              <span>{t('optionMenu.edit')}</span>
            </button>
            <button
              onClick={handleTogglePreached}
              className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
              role="menuitem"
                  >
              <span>
                {effectiveIsPreached
                  ? t('optionMenu.markAsNotPreached')
                  : t('optionMenu.markAsPreached')}
              </span>
            </button>
            {series && (
              currentSeries ? (
                <>
                  <button
                    onClick={handleChangeSeries}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
                    role="menuitem"
                              >
                    <span>{t('workspaces.series.actions.moveToDifferentSeries')}</span>
                  </button>
                  <button
                    onClick={handleRemoveFromSeries}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
                    role="menuitem"
                              >
                    <span>{t('workspaces.series.actions.removeFromSeries')}</span>
                  </button>
                </>
              ) : (
                <button
                  onClick={handleAddToSeries}
                  className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
                  role="menuitem"
                          >
                  <span>{t('workspaces.series.actions.addToSeries')}</span>
                </button>
              )
            )}
            {/* Provenance sits with the other "what is this sermon connected to" actions, and
                the label says which of the two things the click will do. */}
            <button
              onClick={handleEditSourceNotes}
              className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
              role="menuitem"
                  >
              <span>
                {(sermon.sourceNoteIds?.length ?? 0) > 0
                  ? t('sermon.sourceNotes.menuEdit')
                  : t('sermon.sourceNotes.menuAdd')}
              </span>
            </button>
            {extraItems && extraItems.length > 0 && (
              <div className="border-t border-gray-200 dark:border-gray-600">
                {extraItems.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    title={item.title}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (item.disabled) return;
                      closeMenu();
                      item.onSelect();
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-600 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={handleDelete}
              className="w-full text-left px-4 py-2 text-sm text-red-600 dark:text-red-300 hover:bg-gray-100 dark:hover:bg-gray-600 flex justify-between items-center"
              role="menuitem"
                  >
              <span>{t('optionMenu.delete')}</span>
            </button>
          </div>
        </div>
      )}

      {showEditModal && <EngineEditSermonModal key={sermon.id} sermonId={sermon.id} onClose={handleCloseEditModal} />}

      {engineDateAction && <EnginePreachDateModal key={`${sermon.id}:${engineDateAction.kind}`} sermonId={sermon.id}
        action={engineDateAction} onClose={() => setEngineDateAction(null)} />}

      {showSeriesSelector && <SeriesMembershipDialog seriesId={currentSeries?.id ?? ''} member={{ type: 'sermon', refId: sermon.id }}
        mode={seriesSelectorMode === 'remove' ? 'remove' : 'target'} onClose={() => setShowSeriesSelector(false)} />}

      {showSourceNotePicker && sourceNoteOpening && (
        <SourceNotePickerModal
          selectedNoteIds={sourceNoteOpening.noteIds ?? []}
          saving={savingSourceNotes}
          returnFocusTo={triggerRef}
          onSave={async (noteIds, touched) => {
            // `force`: the dialog only asks when the person actually changed the ticks, so an
            // identical-looking set is still a deliberate choice and must reach the server —
            // it may differ from what the server now holds.
            const result = await setSourceNotes(noteIds, sourceNoteOpening, { force: true, touched });
            if (result.outcome === 'stale') {
              // RE-ARM THE PROOF, not just the checkboxes. The dialog adopts the server's list,
              // but a second press still has to vouch for something the server recognises —
              // keep the opening context from the refusal and "mine wins" becomes possible.
              // Without this the same press is refused for ever, which is a dead end wearing
              // the clothes of a safety feature.
              setSourceNoteOpening({
                sermonId: sourceNoteOpening.sermonId,
                noteIds: result.serverNoteIds ?? [],
                revision: result.serverRevision ?? sourceNoteOpening.revision,
              });
            }
            return result;
          }}
          onClose={() => {
            setShowSourceNotePicker(false);
            setSourceNoteOpening(null);
          }}
        />
      )}
      {confirmDialog}
    </div>
  );
}
