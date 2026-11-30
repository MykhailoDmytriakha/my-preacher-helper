'use client';

import {
    BookmarkIcon,
    ChevronDoubleLeftIcon,
    ChevronDoubleRightIcon,
    DocumentTextIcon,
    ListBulletIcon,
    TagIcon,
} from '@heroicons/react/24/outline';
import React from 'react';

import { type MarkdownOutlineControl } from '@/hooks/useMarkdownOutline';
import { NEUTRAL_CAPTION } from '@/utils/themeColors';
import { useTranslation } from '@locales/useTranslation';

import { NoteOutlineTree } from './NoteOutlineTree';

const OUTLINE_LABEL_KEY = 'notePanel.outline';

interface NoteSidePanelProps {
    /** Shared with the note text, so folding here folds there. */
    outline: MarkdownOutlineControl;
    /**
     * False while editing: the text is a Tiptap editor there, not the folding renderer,
     * so a fold arrow would be a control that does nothing. The outline stays as a map
     * of the note.
     */
    foldable: boolean;
    /** The section currently being read, highlighted so the map says where you are. */
    activeSectionId?: string | null;
    collapsed: boolean;
    onToggleCollapsed: () => void;
    /** Drives the dot on the rail's sermon icon — shown only when there really is one. */
    hasSermons?: boolean;
    /** "Created 10 March 2026" — metadata, so it lives with the metadata. */
    meta?: React.ReactNode;
    scriptureRefs: React.ReactNode;
    /** Null where the document carries none (a comment): no section, no rail icon. */
    tags: React.ReactNode | null;
    /** False where a text this short has no headings to map (a comment): no outline section, no rail icon. */
    outlineShown?: boolean;
    sermons?: React.ReactNode;
}

const RAIL_BUTTON =
    'flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-200/70 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-gray-800';

const SECTION_LABEL =
    `text-[11px] font-bold uppercase tracking-[0.06em] ${NEUTRAL_CAPTION}`;

/**
 * Everything about the note that is not the note's text: the sermons built on it, its table
 * of contents, scripture references and tags. Previously these sat in a tray under the text
 * and had to be scrolled to.
 *
 * It fills its workspace and scrolls on its own: the outline is a map you consult WHILE reading, so
 * it must not travel away with the text it describes.
 */
export function NoteSidePanel({
    outline,
    outlineShown = true,
    foldable,
    activeSectionId,
    collapsed,
    onToggleCollapsed,
    hasSermons = false,
    meta,
    scriptureRefs,
    tags,
    sermons,
}: NoteSidePanelProps) {
    const { t } = useTranslation();

    if (collapsed) {
        return (
            <aside
                className="hidden h-full min-h-0 w-[52px] shrink-0 flex-col items-center gap-1 self-start border-r border-gray-200 bg-gray-50 py-3 lg:flex dark:border-gray-800 dark:bg-gray-900/40"
            >
                <button
                    type="button"
                    onClick={onToggleCollapsed}
                    title={t('notePanel.show')}
                    aria-label={t('notePanel.show')}
                    aria-expanded={false}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 transition-colors hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                    <ChevronDoubleRightIcon className="h-4 w-4" />
                </button>
                <div className="my-2 h-px w-6 bg-gray-200 dark:bg-gray-700" />
                {/* Says what is behind the rail, so a hidden panel still advertises what it
                    holds — and each icon is the way back in. The sermons first, as in the open panel; a guest
                    reading a shared note has no sermons to look for: no block, no icon. */}
                {sermons !== undefined ? (
                    <button type="button" onClick={onToggleCollapsed} title={t('notePanel.sermons')} aria-label={t('notePanel.sermons')} className={`relative ${RAIL_BUTTON}`}>
                        <DocumentTextIcon className="h-[17px] w-[17px]" />
                        {hasSermons && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-blue-500" />}
                    </button>
                ) : null}
                {outlineShown ? (
                    <button type="button" onClick={onToggleCollapsed} title={t(OUTLINE_LABEL_KEY)} aria-label={t(OUTLINE_LABEL_KEY)} className={RAIL_BUTTON}>
                        <ListBulletIcon className="h-[17px] w-[17px]" />
                    </button>
                ) : null}
                <button type="button" onClick={onToggleCollapsed} title={t('studiesWorkspace.scriptureRefs')} aria-label={t('studiesWorkspace.scriptureRefs')} className={RAIL_BUTTON}>
                    <BookmarkIcon className="h-[17px] w-[17px]" />
                </button>
                {tags ? (
                    <button type="button" onClick={onToggleCollapsed} title={t('studiesWorkspace.tags')} aria-label={t('studiesWorkspace.tags')} className={RAIL_BUTTON}>
                        <TagIcon className="h-[17px] w-[17px]" />
                    </button>
                ) : null}
            </aside>
        );
    }

    return (
        <aside
            data-note-scroll-region="panel"
            className="hidden h-full min-h-0 w-[272px] shrink-0 flex-col gap-4 self-start overflow-y-auto overscroll-y-contain border-r border-gray-200 bg-gray-50 px-3.5 pb-24 pt-4 lg:flex dark:border-gray-800 dark:bg-gray-900/40"
        >
            <div className="flex items-start justify-between gap-2">
                <div className={`min-w-0 text-xs leading-[17px] ${NEUTRAL_CAPTION}`}>{meta}</div>
                <button
                    type="button"
                    onClick={onToggleCollapsed}
                    title={t('notePanel.hide')}
                    aria-label={t('notePanel.hide')}
                    aria-expanded
                    className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 transition-colors hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
                >
                    <ChevronDoubleLeftIcon className="h-3.5 w-3.5" />
                </button>
            </div>

            {/* The sermons first (the owner, 2026-11-30, board «Проповеди из заметки — наверх», variant C): at the
                bottom of the panel they sat under every passage and tag, out of sight. `empty:hidden`: SermonsBuiltOnNote
                renders nothing for a note that is not saved yet (there is nothing on the server to preach from), and a
                divider around emptiness reads as a bug. On a saved note it always renders — the list with its heading,
                or one quiet line with the door to a new sermon. */}
            {/* Its rule is under it, before the outline; with no outline (a comment) the passages' own rule follows. */}
            <div className={`flex flex-col gap-2 empty:hidden ${outlineShown ? 'border-b border-gray-200 pb-3.5 dark:border-gray-800' : ''}`} data-testid="note-panel-sermons">
                {sermons}
            </div>

            {outlineShown ? <OutlineSection outline={outline} foldable={foldable} activeSectionId={activeSectionId} /> : null}

            <div className="flex flex-col gap-2 border-t border-gray-200 pt-3.5 dark:border-gray-800">
                {scriptureRefs}
            </div>

            <div className="flex flex-col gap-2 border-t border-gray-200 pt-3.5 empty:hidden dark:border-gray-800">
                {tags}
            </div>
        </aside>
    );
}

/** The note's table of contents in the panel: its headings to jump to and fold, or the line saying it has none yet. */
function OutlineSection({ outline, foldable, activeSectionId }: Pick<NoteSidePanelProps, 'outline' | 'foldable' | 'activeSectionId'>) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <span className={SECTION_LABEL}>{t(OUTLINE_LABEL_KEY)}</span>
                {foldable && outline.sectionIds.length > 1 && (
                    <button
                        type="button"
                        onClick={outline.toggleAll}
                        className="rounded px-1 text-[11px] text-emerald-600 transition-colors hover:text-emerald-700 dark:text-emerald-400"
                    >
                        {outline.everythingCollapsed
                            ? t('textOutline.expandAll')
                            : t('textOutline.collapseAll')}
                    </button>
                )}
            </div>

            {outline.hasSections ? (
                <NoteOutlineTree
                    outline={outline}
                    foldable={foldable}
                    activeSectionId={activeSectionId}
                />
            ) : (
                <p className={`px-2 text-xs leading-4 ${NEUTRAL_CAPTION}`}>
                    {t('notePanel.outlineEmpty')}
                </p>
            )}
        </div>
    );
}

export default NoteSidePanel;
