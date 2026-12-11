"use client";

import {
  AlertCircle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  MessageSquareText,
  RefreshCw,
  ScrollText,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type ReactNode } from "react";

import OptionMenu from "@/components/dashboard/OptionMenu";
import { ExportTxtModal } from "@/components/export-buttons";
import { exportPlanToWord } from "@/components/export-buttons/exportPlanToWord";
import SourceNoteChips from "@/components/sermon/SourceNoteChips";
import { Chip } from "@/components/ui/Chip";
import hoverActions from "@/components/ui/HoverActions.module.css";
import { PreachDate, Sermon, Series } from "@/models/models";
import { resolveAppLocale } from "@/utils/appLocale";
import { sermonLanguage } from "@/utils/documentLanguage";
import { getExportContent } from "@/utils/exportContent";
import {
  countPreachDatesByStatus,
  getEffectiveIsPreached,
  getLatestPreachedDate,
  getSermonHeadlineDay,
  getUpcomingPlannedDate,
  type SermonHeadlineDay,
} from "@/utils/preachDateStatus";
import { getSeriesForRef } from "@/utils/seriesMembership";
import { ThoughtSnippet } from "@/utils/sermonSearch";
import { sermonVersePlaces } from "@/utils/sermonVersePlaces";
import { getTagStyle, getStructureIcon } from "@/utils/tagUtils";
import { useTranslation } from "@locales/useTranslation";
import { buildChipClasses } from "@utils/chipClasses";
import { getContrastColor } from "@utils/color";
import { formatDateOnly, extractIsoString } from "@utils/dateFormatter";
import { toDateOnlyKey } from "@utils/dateOnly";
import { getSermonPlanData, isSermonReadyForPreaching, preachingRoute } from "@utils/sermonPlanAccess";

import HighlightedText from "../HighlightedText";

/**
 * THE SERMON CARD — the main thing in sight, the rest where it always lies.
 *
 * Chosen by the owner on the design canvas (round 5, «Только «Проповедовать»», 10.12.2026): the
 * card shows the sermon (title, every place of Scripture with its words), the series and the note it
 * grew from, ONE day — a passed day waiting for an answer, the day ahead, or the day it was preached —
 * and the one action that cannot wait: «Проповедовать», straight into preaching mode, when the plan
 * is written. Everything else (created, updated, thoughts, every day, export, delete) lies in «⋯».
 * The whole card opens the sermon: a tap on the words of a verse is a tap on the sermon.
 */

interface SermonCardProps {
  sermon: Sermon;
  series?: Series[];
  searchQuery?: string;
  searchSnippets?: ThoughtSnippet[];
}

const ICON = "h-3.5 w-3.5";

/** A calendar day as the card says it: «вс 22.11» — the weekday tells which service. Stored with a time, it is its day. */
function shortDay(value: string, locale: string): string {
  const ymd = toDateOnlyKey(value) ?? value;
  const [year, month, day] = ymd.split("-").map(Number);
  if (!year || !month || !day) return ymd;
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(year, month - 1, day));
  return `${weekday} ${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}`;
}

/** The same day in words for the question in «⋯»: «Воскресенье, 6 декабря». */
function longDay(value: string, locale: string): string {
  const ymd = toDateOnlyKey(value) ?? value;
  const [year, month, day] = ymd.split("-").map(Number);
  if (!year || !month || !day) return ymd;
  const text = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(new Date(year, month - 1, day));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DAY_LOOK: Record<SermonHeadlineDay["kind"], { tone: "rose" | "amber" | "emerald"; icon: ReactNode; titleKey: string }> = {
  missed: { tone: "rose", icon: <AlertCircle className={ICON} />, titleKey: "sermonCard.missed" },
  upcoming: { tone: "amber", icon: <CalendarClock className={ICON} />, titleKey: "sermonCard.upcoming" },
  preached: { tone: "emerald", icon: <CheckCircle2 className={ICON} />, titleKey: "sermonCard.preached" },
};

function SermonCardVerse({ sermon, searchQuery }: { sermon: Sermon; searchQuery: string }) {
  const { language } = useTranslation();
  const parts = useMemo(
    () => sermonVersePlaces(sermon.verse || "", { locale: resolveAppLocale(language), written: sermonLanguage(sermon) }),
    [sermon, language],
  );
  if (!sermon.verse?.trim()) return null;
  return (
    <div className="mt-3 flex flex-col gap-2" data-testid="sermon-verse-places">
      {parts.lead && (
        <p className="line-clamp-2 text-[15px] leading-[22px] text-gray-500 dark:text-gray-400">
          <HighlightedText text={parts.lead} searchQuery={searchQuery} />
        </p>
      )}
      {parts.places.map((place, index) => (
        <p key={`${place.reference}-${index}`} className="line-clamp-2 text-[15px] leading-[22px] text-gray-600 dark:text-gray-400">
          <span className="font-semibold text-gray-900 dark:text-gray-100">
            <HighlightedText text={place.reference} searchQuery={searchQuery} />
          </span>
          {place.words && (
            <>
              {" "}
              <span className="font-serif">
                <HighlightedText text={place.words} searchQuery={searchQuery} />
              </span>
            </>
          )}
        </p>
      ))}
    </div>
  );
}

/**
 * A list card says WHY it was found and stays a card: two matching thoughts and how many more
 * (BUG-20260911-collapsed-card-renders-unbounded-search-snippets, the same rule as the study card).
 * The sermon itself shows them all.
 */
const CARD_SNIPPET_LIMIT = 2;

function SermonCardSnippets({ sermonId, searchQuery, searchSnippets }: { sermonId: string; searchQuery: string; searchSnippets: ThoughtSnippet[] }) {
  const { t } = useTranslation();
  if (searchSnippets.length === 0) return null;
  const hidden = searchSnippets.length - CARD_SNIPPET_LIMIT;

  return (
    <div className="mt-3 space-y-2">
      {searchSnippets.slice(0, CARD_SNIPPET_LIMIT).map((snippet, idx) => (
        <div
          key={`${sermonId}-snippet-${idx}`}
          className="text-sm text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800/60 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 flex flex-col gap-2"
        >
          {snippet.text && (
            <span className="line-clamp-3" style={{ wordBreak: 'keep-all' }}>
              <HighlightedText text={snippet.text} searchQuery={searchQuery} />
            </span>
          )}
          {snippet.tags.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {snippet.tags.map((tag) => {
                const { className, style } = getTagStyle(tag);
                const iconInfo = getStructureIcon(tag);
                return (
                  <Chip key={tag} tone="custom" size="sm" wrapLabel className={className} style={style}
                    icon={iconInfo && <span className={`shrink-0 ${iconInfo.className}`} dangerouslySetInnerHTML={{ __html: iconInfo.svg }} />}
                  >
                    <HighlightedText text={tag} searchQuery={searchQuery} />
                  </Chip>
                );
              })}
            </div>
          )}
        </div>
      ))}
      {hidden > 0 && (
        <p className="px-1 text-xs text-gray-500 dark:text-gray-400">
          {t('dashboard.moreMatchingThoughts', { count: hidden })}
        </p>
      )}
    </div>
  );
}

/** What the card no longer shows, for the top of «⋯»: created, updated, thoughts, and every day that is named. */
function sermonFacts(
  sermon: Sermon,
  t: (key: string) => string,
  days: { missed: PreachDate | null; upcoming: PreachDate | null; latestPreached: PreachDate | null },
) {
  const createdDate = sermon.date ? formatDateOnly(sermon.date.slice(0, 10)) : "";
  const updatedIso = extractIsoString(sermon.updatedAt);
  const updatedDate = updatedIso ? formatDateOnly(updatedIso.slice(0, 10)) : "";
  const thoughtCount = sermon.thoughts?.length || 0;
  const { missed, upcoming, latestPreached } = days;
  return [
    ...(createdDate ? [{ key: "created", icon: <Calendar className={ICON} />, label: t("dashboard.created"), value: createdDate }] : []),
    ...(updatedDate ? [{ key: "updated", icon: <RefreshCw className={`${ICON} text-blue-500`} />, label: t("dashboard.updated"), value: updatedDate }] : []),
    ...(thoughtCount > 0 ? [{ key: "thoughts", icon: <MessageSquareText className={ICON} />, label: t("sermonCard.thoughts"), value: String(thoughtCount) }] : []),
    ...(latestPreached?.date ? [{ key: "preached", icon: <CheckCircle2 className={`${ICON} text-emerald-600 dark:text-emerald-400`} />, label: t("dashboard.preached"), value: formatDateOnly(latestPreached.date) }] : []),
    ...(missed?.date ? [{ key: "missed", icon: <AlertCircle className={`${ICON} text-rose-600 dark:text-rose-300`} />, label: t("sermonCard.planned"), value: formatDateOnly(missed.date) }] : []),
    ...(upcoming?.date ? [{ key: "planned", icon: <CalendarClock className={`${ICON} text-amber-600 dark:text-amber-300`} />, label: t("sermonCard.planned"), value: formatDateOnly(upcoming.date) }] : []),
  ];
}

export default function SermonCard({
  sermon,
  series = [],
  searchQuery = "",
  searchSnippets = [],
}: SermonCardProps) {
  const { t, language } = useTranslation();
  const router = useRouter();
  const [txtExportOpen, setTxtExportOpen] = useState(false);
  // The day opens the same «⋯»: for a passed day its first line is the question about that day.
  const [menuOpen, setMenuOpen] = useState(false);
  // Opened from the day by a key: focus goes into the menu, and Escape brings it back to the day.
  const [openedByKeyOnDay, setOpenedByKeyOnDay] = useState(false);
  const dayRef = useRef<HTMLButtonElement>(null);
  // A Word file is being built: the item waits, as the export button always did.
  const [wordExporting, setWordExporting] = useState(false);

  const effectiveIsPreached = getEffectiveIsPreached(sermon);
  const headline = getSermonHeadlineDay(sermon);
  const upcoming = getUpcomingPlannedDate(sermon);
  const latestPreached = getLatestPreachedDate(sermon);
  const missedDate = headline?.kind === "missed" ? headline.date : null;
  // Preached and nothing ahead: the work is done, the card is for remembering — no button.
  const preachNow = isSermonReadyForPreaching(sermon) && (!effectiveIsPreached || Boolean(upcoming));
  const missingPreachDates = effectiveIsPreached && countPreachDatesByStatus(sermon, "preached") === 0;
  const planData = getSermonPlanData(sermon);

  // Which series is this sermon in — DERIVED from the loaded series list
  // (series.items is the sole truth; the deprecated sermon.seriesId is ignored).
  const sermonSeries = getSeriesForRef(sermon.id, series);
  const hasSourceNotes = (sermon.sourceNoteIds?.length ?? 0) > 0;

  const facts = sermonFacts(sermon, t, { missed: missedDate, upcoming, latestPreached });

  const getTxtContent = (format: "plain" | "markdown", options?: { includeTags?: boolean; type?: "thoughts" | "plan" }) =>
    // The window's whole choice goes on — «Thoughts / Plan» too (BUG-20261122-export-txt-plan-choice-lost).
    getExportContent(sermon, undefined, { format, includeTags: options?.includeTags, type: options?.type });

  const exportItems = [
    {
      key: "word",
      label: t("export.wordTitle"),
      disabled: !planData || wordExporting,
      title: planData ? undefined : t("export.noPlanForWord"),
      onSelect: () => {
        if (!planData || wordExporting) return;
        setWordExporting(true);
        void exportPlanToWord({ planData, sermonTitle: sermon.title })
          .catch((error) => console.error("Error exporting to Word:", error))
          .finally(() => setWordExporting(false));
      },
    },
    { key: "txt", label: t("export.txtTitle"), onSelect: () => setTxtExportOpen(true) },
  ];

  const dayLook = headline ? DAY_LOOK[headline.kind] : null;
  const hasBottomRow = preachNow || missingPreachDates || Boolean(headline);
  const hasBelongsRow = Boolean(sermonSeries) || hasSourceNotes;

  return (
    <div
      className={`group relative flex h-full flex-col rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-200 transition-shadow hover:shadow-md dark:bg-gray-800 dark:ring-gray-700 ${hoverActions.row}`}
      data-testid={`sermon-card-${sermon.id}`}
    >
      {/* The whole card is the way into the sermon; everything that does something else sits above it. */}
      <Link
        href={`/sermons/${sermon.id}`}
        aria-label={t("sermonCard.open", { title: sermon.title })}
        className="absolute inset-0 z-0 rounded-[inherit] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        data-testid="sermon-open-link"
      />

      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 text-[17px] font-semibold leading-snug text-gray-900 dark:text-gray-50">
          <HighlightedText text={sermon.title} searchQuery={searchQuery} />
        </h3>
        <div className="-mr-2 -mt-1">
          {/*
            The SAME series list this card derives its badge from. Without it the menu hid
            every series action, so filing a list of sermons into series meant opening and
            closing each one; the card knew the answer and did not pass it on.
          */}
          <OptionMenu
            sermon={sermon}
            series={series}
            revealOnCardHover
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open);
              if (!open) setOpenedByKeyOnDay(false);
            }}
            focusFirstItem={openedByKeyOnDay}
            returnFocusTo={openedByKeyOnDay ? dayRef : undefined}
            missedDate={missedDate}
            missedDateLabel={missedDate ? longDay(missedDate.date, language) : ""}
            facts={facts}
            extraItems={exportItems}
          />
        </div>
      </div>

      <SermonCardVerse sermon={sermon} searchQuery={searchQuery} />

      <SermonCardSnippets sermonId={sermon.id} searchQuery={searchQuery} searchSnippets={searchSnippets} />

      {(hasBelongsRow || hasBottomRow) && (
        <div className="mt-auto flex flex-col gap-2 pt-4">
          {hasBelongsRow && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {sermonSeries && (
                <Chip
                  tone="custom"
                  size="sm"
                  className="relative z-10 min-h-8 max-w-[200px] hover:opacity-80"
                  style={sermonSeries.color ? {
                    backgroundColor: sermonSeries.color,
                    color: getContrastColor(sermonSeries.color),
                  } : {}}
                  onClick={(e) => {
                    e.stopPropagation();
                    // Inside the app, never a full page load: a reload freezes this page for Back and the series
                    // waits for the device storage it holds (BUG-20261020-released-page-back-says-local-failure).
                    router.push(`/series/${sermonSeries.id}`);
                  }}
                  title={sermonSeries.title}
                >
                  <span className="block truncate">{sermonSeries.title}</span>
                </Chip>
              )}
              {hasSourceNotes && <SourceNoteChips sermon={sermon} compact />}
            </div>
          )}

          {hasBottomRow && (
            <div className="flex min-h-11 items-center gap-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {missingPreachDates ? (
                  <Chip tone="amber" size="sm" className="gap-1.5 animate-pulse" title={t("calendar.noPreachDatesWarning")} icon={<AlertCircle className="w-3 h-3" />}>
                    {t("calendar.noPreachDatesWarning")}
                  </Chip>
                ) : headline && dayLook ? (
                  <button
                    ref={dayRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label={t(dayLook.titleKey, { date: formatDateOnly(headline.date.date) })}
                    title={t(dayLook.titleKey, { date: formatDateOnly(headline.date.date) })}
                    onClick={(event) => {
                      event.preventDefault();
                      // Not the functional form: a click outside an open menu closes it first (capture), and this
                      // press must then leave it closed, not reopen it.
                      setMenuOpen(!menuOpen);
                      // A key press (detail 0) moves into the menu; a mouse or a finger leaves no focus ring on the day.
                      setOpenedByKeyOnDay(event.detail === 0 && !menuOpen);
                      if (event.detail > 0) event.currentTarget.blur();
                    }}
                    className={`${buildChipClasses({ tone: dayLook.tone, size: "sm", interactive: true })} relative z-10 min-h-8 gap-1 tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
                    data-testid={`sermon-day-${headline.kind}`}
                  >
                    {dayLook.icon}
                    <span>{shortDay(headline.date.date, language)}</span>
                  </button>
                ) : null}
              </div>
              {preachNow && (
                <Link
                  href={preachingRoute(sermon.id)}
                  className="relative z-10 -mr-1 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-green-600 px-3.5 text-sm font-semibold text-white transition-colors hover:bg-green-700 dark:hover:bg-green-500"
                >
                  <ScrollText className="h-4 w-4" aria-hidden="true" />
                  {t("plan.preachButton")}
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      <ExportTxtModal
        isOpen={txtExportOpen}
        onClose={() => setTxtExportOpen(false)}
        getContent={getTxtContent}
        hasPlan={Boolean(planData)}
      />
    </div>
  );
}
