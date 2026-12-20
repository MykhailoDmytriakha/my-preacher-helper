'use client';

import { ArrowsRightLeftIcon, ArrowUpOnSquareIcon, BookOpenIcon, CheckCircleIcon, DocumentDuplicateIcon, LanguageIcon, MagnifyingGlassIcon, MinusCircleIcon, NumberedListIcon, PlusCircleIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type MouseEvent, type SVGProps } from 'react';
import { createPortal } from 'react-dom';


import { AnalysisIcon, CommentIcon, ParagraphIcon } from '@/components/Icons';
import { useModalLayer } from '@/hooks/useModalLayer';
import { recordDiagnostic } from '@/utils/appDiagnostics';
import { dropSystemSelection, inEditable, WORD_FOR_THE_SYSTEM } from '@/utils/systemSelection';
import { atPoint, besideContact, clamp, EDGE, visibleArea, type Box, type MenuSpot, type Size } from '@/utils/verseMenuPlacement';
import { useTranslation } from '@locales/useTranslation';

import { VERSE_TEXT_STYLE } from '../BookRibbon';


import type { PassageDoings } from './passageDoings';
import type { VerseAt } from './passagePick';
import type { VerseCopy, VerseMenuAt } from './useVerseCopy';

/** A verse's door to one kind of comment: «Комментарий» or «Абзац», «Изменить …» where one of that kind starts at the verse. */
export type VerseComment = {
  labelOf: (verse: { chapter: number; verse: number }) => string;
  open: (verse: { chapter: number; verse: number }, entry?: { opener?: HTMLElement | null; keyboard: boolean }) => void;
};

/** «Разобрать отрывок» carries its mark in the app's blue, as on the canvas «Разбор структуры» (the owner, 2026-10-29). */
const AnalysisMenuIcon = ({ className, ...props }: SVGProps<SVGSVGElement>) => <AnalysisIcon {...props} className={`${className ?? ''} text-indigo-600 dark:text-indigo-400`} />;

const GAP = 10;
/** How long after a grip's lift the menu it brought back takes no pointer click: the click that lift may send is not a choice. */
const AFTER_PULL_CLICK_MS = 600;

type Spot = MenuSpot & { cardTop?: number; cardLeft?: number; cardWidth?: number };

/**
 * A row of the menu. One that cannot act on these verses stays in its place, greyed, and says why by the line it points
 * to (`describedBy`): a press on it does nothing and the menu stays (the owner, 2026-12-14: «если действие неприменимо,
 * понятно покажи это»). It keeps its place in the arrows' way, as a menu's unavailable rows do.
 */
/**
 * A red item lets something go, as the system's menus colour theirs (the owner, 18.12: «Снять выбор» красноватым). Pressed,
 * pointed at or focused, its light tint takes a deeper red: `red-600` on `red-50` is 4.41:1, `red-700` 5.91:1 (WCAG AA 4.5:1,
 * Codex review 18.12).
 */
const LETTING_GO = {
  touch: 'text-red-600 active:bg-red-50 active:text-red-700 dark:text-red-400 dark:active:bg-red-500/10',
  pointer: 'text-red-600 hover:bg-red-50 hover:text-red-700 focus-visible:bg-red-50 focus-visible:text-red-700 dark:text-red-400 dark:hover:bg-red-500/10 dark:focus-visible:bg-red-500/10',
};

function MenuItem({ icon: Icon, label, strong = false, lettingGo = false, touch, disabled = false, describedBy, onSelect }: {
  icon: ComponentType<SVGProps<SVGSVGElement>>; label: string; strong?: boolean; lettingGo?: boolean; touch: boolean; disabled?: boolean;
  describedBy?: string; onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const press = disabled ? undefined : onSelect;
  const state = { 'aria-disabled': disabled || undefined, 'aria-describedby': describedBy };
  return touch ? (
    <button type="button" role="menuitem" {...state} onClick={press} className={`flex h-12 w-full items-center justify-between gap-4 border-b border-gray-200 px-4 text-left text-base last:border-b-0 dark:border-gray-700 ${disabled
      ? 'cursor-default text-gray-400 dark:text-gray-500'
      : lettingGo ? LETTING_GO.touch : 'text-gray-900 active:bg-gray-100 dark:text-gray-100 dark:active:bg-white/10'} ${strong ? 'font-semibold' : ''}`}>
      {label}
      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
    </button>
  ) : (
    // Under a mouse the row under it lights — in the dark theme a step lighter than the menu, not a hint of white (the
    // owner, 01.11: «ховер не работает»).
    <button type="button" role="menuitem" {...state} onClick={press} className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors ${disabled
      ? 'cursor-default text-gray-400 focus-visible:bg-gray-50 dark:text-gray-500 dark:focus-visible:bg-gray-700/50'
      : lettingGo ? LETTING_GO.pointer
        : `text-gray-700 hover:bg-gray-100 focus-visible:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700 dark:focus-visible:bg-gray-700 ${strong ? 'font-semibold text-gray-900 dark:text-white' : ''}`}`}>
      <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
      {label}
    </button>
  );
}

/** The row where it stands now: a turned iPad or a narrowed window has moved it since the press. */
const rowNow = (at: VerseMenuAt) => document.querySelector(`[data-verse="${at.chapter}:${at.verse}"]`)?.getBoundingClientRect() ?? at.row;
const cardWidthFor = (at: VerseMenuAt, { left, right }: Box) => Math.min(rowNow(at).width + 2 * EDGE, right - left - 2 * EDGE);
const gripBoxes = () => Array.from(document.querySelectorAll<HTMLElement>('[data-passage-grip]'))
  .map((grip) => grip.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0);

/** Where the menu and, under a finger, the lifted verse stand: the verse in place, its menu under it or over it. */
function placeMenu(at: VerseMenuAt, menu: Size, card: DOMRect | null): Spot {
  const area = visibleArea();
  if (!card) {
    const grips = at.chosen ? gripBoxes() : [];
    // A mouse's hold leaves no contact on the glass: its menu opens at the pointer, as its right button's does. A menu a
    // grip's lift brought back stands beside that lift too: its click lands beside it.
    return (at.held || at.afterPull !== undefined) && at.touch ? besideContact(at, menu, area, grips) : atPoint(at, menu, area, grips);
  }
  const row = rowNow(at);
  const cardWidth = cardWidthFor(at, area);
  const cardLeft = clamp(row.left - EDGE, area.left + EDGE, area.right - cardWidth - EDGE);
  let cardTop = clamp(row.top - EDGE, area.top + EDGE, area.bottom - card.height - EDGE);
  let menuTop = cardTop + card.height + GAP;
  if (menuTop + menu.height > area.bottom - EDGE) {
    if (cardTop - GAP - menu.height >= area.top + EDGE) menuTop = cardTop - GAP - menu.height;
    else {
      cardTop = Math.max(area.top + EDGE, area.bottom - EDGE - menu.height - GAP - card.height);
      menuTop = cardTop + card.height + GAP;
    }
  }
  const menuLeft = clamp(cardLeft + (area.right - area.left < 640 ? EDGE : 3 * EDGE), area.left + EDGE, area.right - menu.width - EDGE);
  return { menuTop, menuLeft, cardTop, cardLeft, cardWidth };
}

type Choose = (action: () => void) => (event: MouseEvent) => void;
/** The doors from the verses further into Scripture: their words in the other Bibles, and their words found over the whole Bible. */
type VerseReads = { onTranslations?: (verses: VerseAt[]) => void; onWords?: (verses: VerseAt[], keyboard: boolean) => void };

type Passage = NonNullable<ReturnType<VerseCopy['runOf']>>;

/** What the menu acts on, at its top: the verse, or the verses chosen as their place is written — «Притч 16:21–22, 24». */
function MenuHead({ label, words, count, touch, hint }: { label: string; words: string | null; count: number; touch: boolean; hint?: string }) {
  const { t } = useTranslation();
  return (
    <div className={`border-b border-gray-100 dark:border-gray-700 ${touch ? 'px-4 py-3' : 'mb-1 px-2.5 pb-2 pt-1.5'}`}>
      <div data-menu-place="" className="text-sm font-bold text-gray-900 dark:text-white">{label}</div>
      {words !== null ? (
        <div className="line-clamp-2 font-serif text-[13px] leading-snug text-gray-500 dark:text-gray-400">{words}</div>
      ) : (
        <div className="text-xs text-gray-500 dark:text-gray-400">{t('bible.verseCount', { count })}</div>
      )}
      {hint ? <div data-copy-hint="" className="mt-1 text-xs leading-snug text-indigo-600 dark:text-indigo-300">{hint}</div> : null}
    </div>
  );
}

/**
 * What is written on the verses chosen — the bar's own doors (`PassageDoings`), on verses in a row only. A choice with a gap
 * keeps them in their places, greyed, and the line under them says why: no door fills the gap.
 */
function ChosenWrites({ doings, run, touch, choose, closeMenu, whyNot }: {
  doings: PassageDoings; run: Passage | null; touch: boolean; choose: Choose; closeMenu: () => void; whyNot: string;
}) {
  const { t } = useTranslation();
  const apart = !run;
  const why = apart ? whyNot : undefined;
  const onPassage = (doing: (passage: Passage) => void) => choose(() => {
    if (!run) return;
    closeMenu();
    doing(run);
  });
  const { onWrite, onAnalyse, onToOccasion } = doings;
  const rows: { key: string; icon: ComponentType<SVGProps<SVGSVGElement>>; label: string; doing: (passage: Passage) => void }[] = [
    ...(onWrite ? [
      { key: 'comment', icon: CommentIcon, label: t('bible.copy.writeComment'), doing: (passage: Passage) => onWrite('comment', passage) },
      { key: 'paragraph', icon: ParagraphIcon, label: t('bible.copy.writeParagraph'), doing: (passage: Passage) => onWrite('paragraph', passage) },
    ] : []),
    // The analysis's blue mark goes grey with its row when the row cannot act.
    ...(onAnalyse ? [{ key: 'analyse', icon: apart ? AnalysisIcon : AnalysisMenuIcon, label: t('bible.copy.analyse'), doing: onAnalyse }] : []),
    ...(onToOccasion ? [{ key: 'occasion', icon: BookOpenIcon, label: t('careWord.door.action'), doing: onToOccasion }] : []),
  ];
  return (
    <>
      {rows.map((row) => <MenuItem key={row.key} icon={row.icon} label={row.label} touch={touch} disabled={apart} describedBy={why} onSelect={onPassage(row.doing)} />)}
      {apart && rows.length ? (
        <p id={whyNot} data-menu-not-in-row="" className={`text-xs leading-snug text-gray-500 dark:text-gray-400 ${touch ? 'px-4 py-2.5' : 'px-2.5 pb-1.5 pt-1'}`}>{t('bible.copy.onlyInRow')}</p>
      ) : null}
    </>
  );
}

/** What is written on one verse — three things the person does, each its own way in (the owner, 2026-11-12) — and its place for the word for the occasion. */
function VerseWrites({ copy, at, comment, paragraph, analysis, onToOccasion, run, choose }: {
  copy: VerseCopy; at: VerseMenuAt; comment?: VerseComment; paragraph?: VerseComment; analysis: boolean;
  onToOccasion?: (passage: Passage) => void; run: Passage | null; choose: Choose;
}) {
  const { t } = useTranslation();
  const verse = { chapter: at.chapter, verse: at.verse };
  const door = (kind: VerseComment) => choose(() => {
    copy.closeMenu();
    kind.open(verse, at);
  });
  return (
    <>
      {comment ? <MenuItem icon={CommentIcon} label={comment.labelOf(verse)} touch={at.touch} onSelect={door(comment)} /> : null}
      {paragraph ? <MenuItem icon={ParagraphIcon} label={paragraph.labelOf(verse)} touch={at.touch} onSelect={door(paragraph)} /> : null}
      {analysis ? (
        <MenuItem icon={AnalysisMenuIcon} label={t('analysis.verseMenu')} touch={at.touch} onSelect={choose(() => copy.startPassage(verse, { returnToVerse: at.keyboard }))} />
      ) : null}
      {onToOccasion && run ? (
        <MenuItem icon={BookOpenIcon} label={t('careWord.door.action')} touch={at.touch} onSelect={choose(() => { copy.closeMenu(); onToOccasion(run); })} />
      ) : null}
    </>
  );
}

/**
 * Two ways of copying, each its own row: one press copies (the owner, 2026-12-14: «перенеси… «Цитатой» и «С номерами»,
 * отправку»). Sending goes as a quote — a message is read, not studied.
 */
function CopyRows({ copy, verses, touch, choose }: { copy: VerseCopy; verses: VerseAt[]; touch: boolean; choose: Choose }) {
  const { t } = useTranslation();
  return (
    <>
      <MenuItem icon={DocumentDuplicateIcon} label={t('bible.copy.copyQuote')} strong touch={touch} onSelect={choose(() => { void copy.copy(verses, 'quote'); })} />
      <MenuItem icon={NumberedListIcon} label={t('bible.copy.copyNumbered')} touch={touch} onSelect={choose(() => { void copy.copy(verses, 'numbered'); })} />
      {copy.canShare ? (
        <MenuItem icon={ArrowUpOnSquareIcon} label={t('bible.copy.share')} touch={touch} onSelect={choose(() => { void copy.share(verses, 'quote'); })} />
      ) : null}
    </>
  );
}

/**
 * Choosing: «Выбрать несколько» on a verse, «Снять выбор» on the verses chosen; the links of a single verse; and the same
 * verses in the other Bibles — all of them, a gap is no hindrance to reading (the owner, 2026-12-19). Opened by
 * the keyboard over the choice, the menu adds or takes off the verse whose button opened it — the keyboard's press on a
 * verse while choosing (Codex review r2, 2026-12-14).
 */
function ChoiceRows({ copy, at, one, verses, choose, onTranslations, onWords }: { copy: VerseCopy; at: VerseMenuAt; one: VerseAt | null; verses: VerseAt[]; choose: Choose } & VerseReads) {
  const { t } = useTranslation();
  const links = one ? copy.linksOf(one) : null;
  const pressed = { chapter: at.chapter, verse: at.verse };
  const isIn = Boolean(at.chosen?.some((verse) => verse.chapter === pressed.chapter && verse.verse === pressed.verse));
  return (
    <>
      {at.chosen && at.keyboard ? (
        <MenuItem
          icon={isIn ? MinusCircleIcon : PlusCircleIcon}
          label={t(isIn ? 'bible.copy.dropVerse' : 'bible.copy.addVerse', { place: copy.labelOf(pressed) })}
          touch={at.touch}
          onSelect={choose(() => { copy.closeMenu(); copy.toggle(pressed); })}
        />
      ) : null}
      {at.chosen ? (
        <MenuItem icon={XMarkIcon} label={t('bible.copy.clear')} lettingGo touch={at.touch} onSelect={choose(() => { copy.closeMenu(); copy.cancelSelection(); })} />
      ) : (
        <MenuItem icon={CheckCircleIcon} label={t('bible.copy.several')} touch={at.touch} onSelect={choose(() => copy.startPicking({ chapter: at.chapter, verse: at.verse }, at.touch, at.keyboard))} />
      )}
      {onWords ? (
        <MenuItem icon={MagnifyingGlassIcon} label={t('bible.wordPick.take')} touch={at.touch} onSelect={choose(() => { copy.closeMenu(); onWords(verses, at.keyboard); })} />
      ) : null}
      {one && links !== null ? (
        <MenuItem
          icon={ArrowsRightLeftIcon}
          label={links > 0 ? t('bible.copy.linksCount', { count: links }) : t('bible.copy.links')}
          touch={at.touch}
          onSelect={choose(() => copy.openLinks(one))}
        />
      ) : null}
      {onTranslations ? (
        <MenuItem icon={LanguageIcon} label={t('bible.copy.translations')} touch={at.touch} onSelect={choose(() => { copy.closeMenu(); onTranslations(verses); })} />
      ) : null}
    </>
  );
}

/**
 * What the menu is about: the verse pressed, or — opened while verses are chosen — all of them, gaps kept as gaps; the
 * passage they make, none when they have a gap (what is written on verses in a row cannot take them then); and, while one
 * verse is chosen, how to add more, in the words of the hand that chose (the bar's line until 2026-12-14).
 */
function subjectOf(copy: VerseCopy, at: VerseMenuAt, t: (key: string) => string) {
  const verse = { chapter: at.chapter, verse: at.verse };
  const chosen = at.chosen ?? null;
  const verses = chosen ?? [verse];
  const one = verses.length === 1 ? verses[0] : null;
  return {
    verse, chosen, verses, one,
    label: chosen ? copy.placeOf(chosen) : copy.labelOf(verse),
    run: copy.runOf(verses),
    hint: chosen && one ? t(copy.byTouch ? 'bible.copy.severalHint' : 'bible.copy.severalHintMouse') : undefined,
  };
}

function OpenVerseMenu({ copy, at, comment, paragraph, analysis, doings, onTranslations, onWords }: { copy: VerseCopy; at: VerseMenuAt; comment?: VerseComment; paragraph?: VerseComment; analysis: boolean; doings?: PassageDoings } & VerseReads) {
  const { t } = useTranslation();
  const { closeMenu } = copy;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  // The shared layer owns focus only after its positioned menu is visible.
  const layer = useModalLayer({ onClose: closeMenu, focusRing: menuRef, active: spot !== null });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const holdClick = useRef(at.held);
  // The hold's own contact — a pointer already down when the menu opened. Until it has lifted, no press in the menu is a new
  // one: a palm or a second finger touching meanwhile does not unlock the clicks (Codex review, 17.12).
  const holdContact = useRef(at.held ? { lifted: false, fresh: new Set<number>() } : null);
  useEffect(() => {
    const contact = holdContact.current;
    if (!contact) return undefined;
    const down = (event: globalThis.PointerEvent) => {
      contact.fresh.add(event.pointerId);
      // A mouse presses anew only once its button is up, wherever it was let go.
      if (!at.touch && event.pointerType === 'mouse') contact.lifted = true;
    };
    // The system can take a hold over and tell the page nothing of its lift. A touch alone on the glass says that the hold's is gone: the menu must not
    // stay deaf. A palm or a second finger beside it makes two.
    const alone = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      contact.lifted = true;
      if (event.target instanceof Node && menuRef.current?.parentElement?.contains(event.target)) holdClick.current = false;
    };
    const up = (event: globalThis.PointerEvent) => { if (!contact.fresh.delete(event.pointerId)) contact.lifted = true; };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('touchstart', alone, { capture: true, passive: true });
    return () => {
      window.removeEventListener('touchstart', alone, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, [at.touch]);
  // A finger's or a Pencil's menu opens while the hold is still down, before iPadOS starts its own long-press selection (the
  // owner's iPad, 17.12: «оно ещё сверху ещё одно выделяет»). The menu stands beside the contact (`besideContact`), so the
  // system finds no words under it; whatever it selects all the same lands outside the text, where the text's guard does not
  // reach, and is taken off while the menu is open, as under the system's own menus. The technical report says so once.
  useEffect(() => {
    if (!at.touch) return undefined;
    let said = false;
    // A dialog opened over the menu keeps its own selection: only what the hold's system gesture makes on the page is ours.
    const overUs = (node: Node | null) => {
      const owner = (node instanceof Element ? node : node?.parentElement)?.closest('[data-modal-layer], [aria-modal="true"], dialog[open]');
      return Boolean(owner && menuRef.current && !owner.contains(menuRef.current));
    };
    const drop = () => {
      if (overUs(window.getSelection()?.anchorNode ?? null)) return;
      if (!dropSystemSelection() || said) return;
      said = true;
      recordDiagnostic('verse-pick', { source: 'touch', result: 'selection-cleared-over-menu' });
    };
    const stop = (event: Event) => {
      const target = event.target as Node | null;
      if (!inEditable(target) && !overUs(target)) event.preventDefault();
    };
    drop();
    document.addEventListener('selectionchange', drop);
    document.addEventListener('selectstart', stop, true);
    return () => {
      document.removeEventListener('selectionchange', drop);
      document.removeEventListener('selectstart', stop, true);
    };
  }, [at.touch]);
  const whyNot = useId();
  const place = useCallback(() => {
    if (!menuRef.current) return;
    // The lifted verse takes its width first: its height, rewrapped, decides where the menu stands.
    const card = cardRef.current;
    if (card) card.style.width = `${cardWidthFor(at, visibleArea())}px`;
    // Its whole height, not the height a room it was squeezed into gave it: a turned screen may give it room again.
    const box = menuRef.current.getBoundingClientRect();
    setSpot(placeMenu(at, { width: box.width, height: Math.max(box.height, menuRef.current.scrollHeight) }, card?.getBoundingClientRect() ?? null));
  }, [at]);
  useLayoutEffect(place, [place]);
  // The grips of the verses chosen stay in reach under their menu (the owner, 2026-12-18: «двигать эти чипсы уже сразу»): the
  // backdrop has a hole over each, so a finger or a Pencil takes the grip itself, its own touch and all; the menu steps aside
  // for the pull and comes back at its lift (`useVerseCopy().pullStarted`, `pullEnded`). The grips come a frame after the menu.
  const [holes, setHoles] = useState('');
  useLayoutEffect(() => {
    if (!at.chosen) return undefined;
    let frame = 0;
    let last = '';
    let met = false;
    // Each frame while the menu is open: a pane scrolled under it or a late font moves the grips (Codex review, 18.12). A hole
    // has the grip's own pill shape, so its corners let nothing through to the verse under them.
    const measure = () => {
      const boxes = gripBoxes();
      // The grips have just come under the menu: it steps off them. Later they move with the page, and the menu stays where it is read.
      if (boxes.length && !met) { met = true; place(); }
      // While the contact of the hold is still down, the grips wait: a second finger does not pull one under a menu being held.
      const cut = (holdContact.current && !holdContact.current.lifted ? [] : boxes)
        .map((box) => {
          const r = Math.min(box.height, box.width) / 2;
          return `M${box.left + r} ${box.top}h${box.width - 2 * r}a${r} ${r} 0 0 1 0 ${2 * r}h${2 * r - box.width}a${r} ${r} 0 0 1 0 ${-2 * r}Z`;
        })
        .join('');
      const next = cut ? `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z${cut}")` : '';
      if (next !== last) {
        last = next;
        setHoles(next);
      }
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [at.chosen, place]);

  // A screen turned or a window resized: the menu stays with its verse and on the screen.
  useEffect(() => {
    const seen = window.visualViewport;
    window.addEventListener('resize', place);
    // A pinch under the open menu changes what is in sight, not the window.
    seen?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      seen?.removeEventListener('resize', place);
    };
  }, [place]);

  // Only the one click a hold ends with is not a choice — never a key, never a click after a right button, never a
  // click whose press began in the menu (the lift's click may have gone to the verse, its press's target). A hold opens
  // the menu while the pointer is still down, and the lift may come seconds later (the owner, 2026-12-17): until a new
  // press begins in the menu after the hold's contact has lifted, a pointer's click is not a choice, however late; a click
  // turned away does not unlock the next one.
  // A grip's lift brought this menu back: the click that lift may send is not a choice; a new press in the menu is (Codex review,
  // 18.12: a real quick tap was swallowed).
  const liftClick = useRef(at.afterPull !== undefined);
  const choose = (action: () => void) => (event: MouseEvent) => {
    if (holdClick.current && event.detail > 0) return;
    if (liftClick.current && at.afterPull !== undefined && event.detail > 0 && performance.now() - at.afterPull < AFTER_PULL_CLICK_MS) return;
    action();
  };
  const pressedInMenu = () => {
    if (!holdContact.current || holdContact.current.lifted) holdClick.current = false;
    liftClick.current = false;
  };
  const arrows = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  const { verse, chosen, verses, one, label, run, hint } = subjectOf(copy, at, t);
  const shown = spot ? 'visible' : 'hidden';
  const divider = <div aria-hidden="true" className={at.touch ? 'h-2 bg-gray-100 dark:bg-black/30' : 'mx-1.5 my-1 h-px bg-gray-100 dark:bg-gray-700'} />;
  const occasion = doings?.onToOccasion;
  const writes = chosen ? Boolean(doings?.onWrite || doings?.onAnalyse || occasion) : Boolean(comment || paragraph || analysis || (occasion && run));
  // Under a finger the lifted verse names it; elsewhere the menu's top does.
  const lifted = at.touch && !chosen;
  return createPortal(
    // No system selection or callout over the menu: the lifted verse stands outside the text's card, and the owner's iPad put its
    // selection handle on it (31.10).
    // The layer itself takes no press: its backdrop, card and menu do — so a hole cut in the backdrop over a grip reaches the
    // grip (Codex review, 18.12: the layer's own box caught the press in the hole).
    <div {...layer} className="pointer-events-none fixed inset-0 z-[125] select-none [-webkit-touch-callout:none]" onPointerDownCapture={pressedInMenu}>
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        onClick={choose(closeMenu)}
        onContextMenu={(event) => { event.preventDefault(); if (!holdClick.current) closeMenu(); }}
        // The page stays as it is under the menu, whatever the hand, as on a computer (the owner, 2026-12-17: «не надо поверх
        // накладывать… стекло матовое… чтобы было как на компьютере»).
        className="pointer-events-auto absolute inset-0 cursor-default"
        style={holes ? { clipPath: holes } : undefined}
      >
        {at.touch ? <span data-system-word="" className={WORD_FOR_THE_SYSTEM}>a</span> : null}
      </button>

      {lifted ? (
        // The verse lifted where it stood, over the page: the one the menu is about.
        <div
          ref={cardRef}
          aria-hidden="true"
          className="pointer-events-auto fixed max-h-[45dvh] overflow-y-auto rounded-2xl bg-white px-4 py-3 font-serif leading-[1.65] text-gray-800 shadow-2xl ring-1 ring-gray-900/10 motion-safe:animate-verse-lift dark:bg-gray-800 dark:text-gray-100 dark:ring-white/10"
          style={{ ...VERSE_TEXT_STYLE, top: spot?.cardTop, left: spot?.cardLeft, width: spot?.cardWidth ?? at.row.width, visibility: shown }}
        >
          <span className="mr-1.5 align-super font-sans text-[11px] font-bold text-indigo-500 dark:text-indigo-300">{at.verse}</span>
          {copy.wordsOf(verse)}
        </div>
      ) : null}
      <div
        ref={menuRef}
        role="menu"
        aria-label={t(chosen ? 'bible.copy.chosenMenu' : 'bible.copy.menu', { place: label })}
        onKeyDown={arrows}
        data-verse-menu-of={chosen ? 'chosen' : 'verse'}
        className={`pointer-events-auto fixed max-h-[calc(100dvh-16px)] overflow-y-auto shadow-2xl ring-1 ring-gray-900/10 dark:ring-white/10 ${at.touch
          ? 'w-64 rounded-2xl bg-white dark:bg-gray-800'
          : 'w-72 rounded-xl bg-white p-1.5 dark:bg-gray-800'}`}
        style={{ top: spot?.menuTop ?? at.y, left: spot?.menuLeft ?? at.x, maxHeight: spot?.menuMaxHeight, visibility: shown }}
      >
        {/* One verse chosen: how to add more, in the words of the hand that chose (the bar's line until 2026-12-14). */}
        {lifted ? null : <MenuHead label={label} words={one ? copy.wordsOf(one) : null} count={verses.length} touch={at.touch} hint={hint} />}
        <CopyRows copy={copy} verses={verses} touch={at.touch} choose={choose} />
        {divider}
        <ChoiceRows copy={copy} at={at} one={one} verses={verses} choose={choose} onTranslations={onTranslations} onWords={onWords} />
        {/* What is written on the verses, and their place for the word for the occasion. */}
        {writes ? divider : null}
        {chosen && doings ? <ChosenWrites doings={doings} run={run} touch={at.touch} choose={choose} closeMenu={closeMenu} whyNot={whyNot} /> : null}
        {chosen ? null : <VerseWrites copy={copy} at={at} comment={comment} paragraph={paragraph} analysis={analysis} onToOccasion={occasion} run={run} choose={choose} />}
      </div>
    </div>,
    document.body
  );
}

/**
 * THE MENU OF A VERSE, OR OF THE VERSES CHOSEN — opened by a hold, or by a computer's right button (`VerseHoldSurface`).
 * Under a finger the verse lifts over the page and the menu stands under it, as the phone's own menus do; the page under
 * them is neither dimmed nor blurred, as on a computer (the owner, 2026-12-17). Under a
 * mouse the menu opens at the pointer with what it acts on named at its top. Copy as a quote or numbered · Send (where the
 * device can) · Choose several, or let the choice go · the verse's links · the other Bibles' words · its comment · its paragraph · the passage's
 * analysis · the word for the occasion. While verses are chosen the right button opens it for all of them (the owner,
 * 2026-12-14): its doors are the bar's (`PassageDoings`), and those that write on verses in a row stand greyed, with the
 * reason, when the choice has a gap.
 */
export function VerseMenu({ copy, comment, paragraph, analysis = false, doings, onTranslations, onWords }: { copy: VerseCopy; comment?: VerseComment; paragraph?: VerseComment; analysis?: boolean; doings?: PassageDoings } & VerseReads) {
  if (!copy.menu || typeof document === 'undefined') return null;
  const at = copy.menu;
  const of = at.chosen ? at.chosen.map((one) => `${one.chapter}:${one.verse}`).join(',') : '';
  return <OpenVerseMenu key={`${at.chapter}:${at.verse}:${at.x}:${at.y}:${of}`} copy={copy} at={at} comment={comment} paragraph={paragraph} analysis={analysis} doings={doings} onTranslations={onTranslations} onWords={onWords} />;
}
