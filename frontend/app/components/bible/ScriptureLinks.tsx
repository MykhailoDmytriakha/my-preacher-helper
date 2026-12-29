'use client';

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';

import HighlightedText from '@/components/HighlightedText';
import { Chip } from '@/components/ui/Chip';
import { resolveAppLocale, type AppLocale } from '@/utils/appLocale';
import { referencesInText, type ReferenceInText } from '@/utils/bibleLink';
import { useTranslation } from '@locales/useTranslation';

import type { SheetReference } from './verseSheetGeometry';
import type { BibleId } from '@/utils/bibles';

/**
 * A REFERENCE IN TEXT IS A LINK — "Прочитайте Рим 12:1–2", "Быт. 6:13", "1 Фес. 1:9-10" in a block's
 * text, a plan, a question — drawn as the sermon's verse is drawn, and pressed where it stands. A
 * screen says only what a press does; every screen opens the text over it — a meeting, a sermon being
 * preached with their own window, a page being prepared through `ScriptureLinksInWindow` (`VerseWindow.tsx`),
 * whose window offers the Bible page. Text with no `ScriptureLinks` around it stays as it was, so a
 * note, a shared page or a PDF is untouched.
 */

const SCRIPTURE_LINK_BASE_CLASSES = 'cursor-pointer rounded font-semibold underline underline-offset-4 transition [&_strong]:text-inherit';

/** Default references stand apart from ordinary reading text, including a sermon's opening verse. */
export const SCRIPTURE_LINK_CLASSES =
  `${SCRIPTURE_LINK_BASE_CLASSES} text-indigo-700 decoration-indigo-300 hover:decoration-indigo-600 dark:text-indigo-300 dark:decoration-indigo-500/60 dark:hover:decoration-indigo-300`;

/** Colored surfaces already own a readable foreground; links retain it and their underline. */
const SCRIPTURE_LINK_INHERITED_CLASSES = `${SCRIPTURE_LINK_BASE_CLASSES} text-inherit decoration-current`;
type ScriptureLinkTone = 'default' | 'inherit';

type ScriptureLinksValue = { locale: AppLocale; written: AppLocale | null; onOpen: (reference: SheetReference) => void };

const ScriptureLinksContext = createContext<ScriptureLinksValue | null>(null);

/**
 * References in the text inside are links; `onOpen` gets the one pressed. Each is
 * read in the Bible it was written in (`bibleLink.ts` → `writtenLanguage`): `writtenIn` is the language
 * of the document they belong to (`utils/documentLanguage.ts`) — its words decide a book Russian and
 * Ukrainian write alike, before the words of one text in it.
 */
export function ScriptureLinks({ onOpen, writtenIn = null, children }: { onOpen: (reference: SheetReference) => void; writtenIn?: AppLocale | null; children: ReactNode }) {
  const { language: interfaceLanguage } = useTranslation();
  const locale = resolveAppLocale(interfaceLanguage);
  // The press goes to the latest `onOpen`, but the text inside is not drawn again for a new one: a screen's
  // way to the Bible changes with its address, and the list of notes changes its address on every letter searched.
  const openRef = useRef(onOpen);
  useEffect(() => { openRef.current = onOpen; }, [onOpen]);
  const open = useCallback((reference: SheetReference) => openRef.current(reference), []);
  const value = useMemo(() => ({ locale, written: writtenIn, onOpen: open }), [locale, writtenIn, open]);
  return <ScriptureLinksContext.Provider value={value}>{children}</ScriptureLinksContext.Provider>;
}

/** The language of one document among others inside `ScriptureLinks` — a note on the list of notes, its title and words. */
export function ScriptureWrittenIn({ language, children }: { language: AppLocale | null; children: ReactNode }) {
  const links = useScriptureLinks();
  const value = useMemo(() => (links ? { ...links, written: language ?? links.written } : null), [links, language]);
  return <ScriptureLinksContext.Provider value={value}>{children}</ScriptureLinksContext.Provider>;
}

/**
 * Inside, references stay text again — for what leaves the screen as a document: a PDF drawn
 * under a page that links its references.
 */
export function WithoutScriptureLinks({ children }: { children: ReactNode }) {
  return <ScriptureLinksContext.Provider value={null}>{children}</ScriptureLinksContext.Provider>;
}

/** The mark every reference link carries: a copy of the page turns it back into its words. */
export const SCRIPTURE_LINK_MARK = 'data-scripture-link';
/** The reference a link opens, as JSON on the link itself: a screen can ask which places the visible text names. */
export const SCRIPTURE_REFERENCE_MARK = 'data-scripture-reference';

/** The reference a drawn link opens; nothing for another element or a broken mark. */
export function referenceOfLink(element: Pick<HTMLElement, 'getAttribute'>): SheetReference | null {
  try {
    const value = JSON.parse(element.getAttribute(SCRIPTURE_REFERENCE_MARK) ?? '') as SheetReference | null;
    return value && typeof value.book === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** The screen's way of opening a reference, or null where references stay text. */
export function useScriptureLinks(): ScriptureLinksValue | null {
  return useContext(ScriptureLinksContext);
}

/** The mark every Bible mark beside a reference carries: a copy of the page leaves it out. */
export const SCRIPTURE_BIBLE_MARK = 'data-scripture-bible';

/**
 * The Bible a reference was written in, beside it, where the reader would take its letters elsewhere:
 * a Synodal "Пс 22:1" under an English interface is the Shepherd's psalm, Ps 23:1 (the owner,
 * 2026-10-20, the case canvas row 2.2.1: "the reference's translation"; `writtenInFor`). Not copied
 * with the text.
 */
export function WrittenInMark({ bible }: { bible: BibleId }) {
  const { t } = useTranslation();
  return (
    // The chip runs in the line as words do: a box of its own would let the bracket after it wrap away alone.
    <span className="ml-1 select-none whitespace-nowrap align-middle [&>*]:inline" {...{ [SCRIPTURE_BIBLE_MARK]: '' }}>
      <Chip tone="amber" size="xs" weight="bold" title={t('bible.writtenIn', { translation: t(`bible.translations.${bible}.name`) })}>
        {t(`bible.translations.${bible}.short`)}
      </Chip>
    </span>
  );
}

/** "1 Кор 13:4–7" stays on one line; a longer place, or one written over a line break, wraps as words do. */
const WHOLE_REFERENCE_MAX_LENGTH = 16;
const wrapClasses = (raw: string) =>
  raw.length > WHOLE_REFERENCE_MAX_LENGTH || /[\r\n]/.test(raw)
    ? ''
    // At the largest text size a heading is wider than a phone, and any text is on the narrowest one: there it wraps too.
    : 'min-[360px]:whitespace-nowrap max-sm:[:is(h1,h2,h3,h4)_&]:whitespace-normal';

/** A press that moved this far with words chosen under it was a sweep over the text. */
const SWEEP_PX = 4;

/** Words of this element are chosen. */
function wordsChosenIn(element: Element): boolean {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(element));
}

/**
 * The words of a reference that can be pressed — the one piece every link to Scripture is drawn with. It is a `span`
 * and not a `button` on purpose: browsers lay a button out as a box, and a line may break on either side of a box,
 * so "(" stayed at the end of a line with the reference on the next, and ")." came away from it. Words in a line
 * keep the brackets, quotes and full stops beside them (BUG-20261229-bracket-left-alone-before-reference).
 */
export function PressedReference({ raw, onPress, tone = 'default', reference, children }: {
  /** The reference as written: its length decides whether it may wrap. */
  raw: string;
  onPress: () => void;
  tone?: ScriptureLinkTone;
  /** What the link opens, for a screen that asks which places its text names (`referenceOfLink`). */
  reference?: SheetReference;
  children: ReactNode;
}) {
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  const onClick = (event: MouseEvent<HTMLElement>) => {
    // The text may sit in something pressable — a block row selects its block: the press is the link's.
    event.stopPropagation();
    // The mouse choosing these words ends in a click too, and opens nothing. The words alone do not say it: Safari keeps
    // the earlier choice through a plain press on it, and that press must open.
    const from = pressedAt.current;
    pressedAt.current = null;
    const moved = from !== null && Math.hypot(event.clientX - from.x, event.clientY - from.y) > SWEEP_PX;
    if (moved && wordsChosenIn(event.currentTarget)) return;
    onPress();
  };
  // What a button does with its keys: Enter and Space press it, a key held down presses once, and the page does not scroll.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) onPress();
  };
  return (
    <span
      role="button"
      tabIndex={0}
      onMouseDown={(event) => { pressedAt.current = { x: event.clientX, y: event.clientY }; }}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onDoubleClick={(event) => event.stopPropagation()}
      className={`${tone === 'inherit' ? SCRIPTURE_LINK_INHERITED_CLASSES : SCRIPTURE_LINK_CLASSES} ${wrapClasses(raw)}`}
      {...{ [SCRIPTURE_LINK_MARK]: '', ...(reference ? { [SCRIPTURE_REFERENCE_MARK]: JSON.stringify(reference) } : {}) }}
    >
      {children}
    </span>
  );
}

type ScriptureLinkData = Pick<ReferenceInText, 'raw' | 'reference' | 'writtenIn' | 'citationBible'>;

function ScriptureLink({ found, children, tone = 'default' }: { found: ScriptureLinkData; children: ReactNode; tone?: ScriptureLinkTone }) {
  const links = useScriptureLinks();
  if (!links) return <>{children}</>;
  const open = () => links.onOpen(found.citationBible ? { ...found.reference, visitBible: found.citationBible } : found.reference);
  return (
    <>
      <PressedReference raw={found.raw} onPress={open} tone={tone} reference={found.reference}>{children}</PressedReference>
      {found.writtenIn ? <WrittenInMark bible={found.writtenIn} /> : null}
    </>
  );
}

/** Plain text — a question, a leader's note — with its references as links. */
export function ScriptureText({ text, searchQuery = '', wrapSearchMatches = false, tone = 'default' }: { text: string; searchQuery?: string; wrapSearchMatches?: boolean; tone?: ScriptureLinkTone }) {
  const links = useScriptureLinks();
  const found = useMemo(() => (links ? referencesInText(text, links.locale, links.written) : []), [text, links]);
  // A search lights its matches in the words and inside a link alike: the link stays a link (case
  // 2026-10-12-block-diagram, L8 — the notes' search drew a quote callout as lit words with no link).
  const lit = (words: string) => (searchQuery.trim() ? <HighlightedText text={words} searchQuery={searchQuery} wrapMatches={wrapSearchMatches} /> : words);
  if (found.length === 0) return <>{lit(text)}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const each of found) {
    if (each.start > at) parts.push(<Fragment key={`text-${at}`}>{lit(text.slice(at, each.start))}</Fragment>);
    parts.push(<ScriptureLink key={each.start} found={each} tone={tone}>{lit(each.raw)}</ScriptureLink>);
    at = each.end;
  }
  if (at < text.length) parts.push(<Fragment key={`text-${at}`}>{lit(text.slice(at))}</Fragment>);
  return <>{parts}</>;
}

export { rehypeScriptureLinks, SCRIPTURE_LINK_TAG } from '@/utils/rehypeScriptureLinks';

/** Draws a `SCRIPTURE_LINK_TAG` element of rendered Markdown. */
export function MarkdownScriptureLink({ children, ...props }: { children?: ReactNode; 'data-reference'?: string }) {
  const data = props['data-reference'];
  const found = useMemo(() => {
    try {
      return JSON.parse(data ?? '') as ScriptureLinkData;
    } catch {
      return null;
    }
  }, [data]);
  return found ? <ScriptureLink found={found}>{children}</ScriptureLink> : <>{children}</>;
}
