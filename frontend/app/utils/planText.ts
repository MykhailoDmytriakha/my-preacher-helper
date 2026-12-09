import { buildSectionOutlineCells, buildSectionOutlineMarkdown } from "@/(pages)/(private)/sermons/[id]/plan/buildSectionOutlineMarkdown";

import { formatLegacyPlanHeadings } from "./planHierarchy";
import { legacySectionText, liveNodeIds, PLAN_TEXT_SECTIONS as SECTIONS, readLegacyPlanText, readPlanText } from "./planTextStorage";

import type { PlanTextMap } from "./planTextStorage";
import type { CombinedPlan } from "@/(pages)/(private)/sermons/[id]/plan/types";
import type { PlanData, Sermon, SermonOutline } from "@/models/models";

/**
 * THE TEXT OF A PLAN, KEYED BY THE NODE IT BELONGS TO.
 *
 * The plan used to be stored three times over: the structure in `sermon.outline`, the text
 * in `plan.<section>.outlinePoints`, and the ASSEMBLED document in `plan.<section>.outline`
 * — which is what reading, preaching and export actually took. Three copies of one truth,
 * kept in step by hand, and they drifted: one of the owner's sermons holds three cells of
 * text and zero points in its structure.
 *
 * Now there is one place for text, `sermon.planText`, addressed by node id, and the
 * assembled document is not stored at all — `renderPlan` builds it when someone reads it.
 * A document that is never stored cannot fall out of step with the data it came from.
 *
 * Two properties follow, and they are the whole point:
 *   - a write touches ONE key, so saving one card cannot overwrite another;
 *   - text left behind by a deleted node is inert, because assembly walks the STRUCTURE.
 *
 * Reading understands the old shape too — see `readPlanText`. That is what lets the new
 * code go out while the stored data is still in the old form, which matters here because
 * production and local run against the SAME database.
 */

export { legacySectionText, liveNodeIds, readPlanText, type PlanTextMap } from "./planTextStorage";

type SectionKey = (typeof SECTIONS)[number];

/**
 * THE CELLS A PLAN EDITOR SHOWS ONCE STORAGE HAS SPOKEN — one rule for both plan editors.
 *
 * Storage wins, except for a cell the screen must keep: one being typed into, or one whose
 * write is still queued. A cell storage no longer holds leaves the screen too. Merging the new
 * text over the old screen kept it (BUG-20261003-plan-seeding-keeps-removed-cell): the editor
 * showed text its document had lost, and the next save of that point was refused as a change
 * from another device.
 */
export function mergeStoredPlanText(
  screen: PlanTextMap,
  stored: PlanTextMap,
  keepScreen: (nodeId: string) => boolean
): PlanTextMap {
  const next: PlanTextMap = { ...stored };
  Object.keys(screen).forEach((nodeId) => {
    if (keepScreen(nodeId)) next[nodeId] = screen[nodeId];
  });
  return next;
}

/**
 * The "saved" marks that go with `mergeStoredPlanText`: every stored cell counts as saved unless
 * the screen already says otherwise, and a cell that left the screen leaves its mark behind —
 * kept, it showed an empty card as filled and held its save button disabled.
 */
export function mergeStoredSavedFlags(
  saved: Record<string, boolean>,
  stored: PlanTextMap,
  keepScreen: (nodeId: string) => boolean
): Record<string, boolean> {
  const next: Record<string, boolean> = Object.fromEntries(Object.keys(stored).map((nodeId) => [nodeId, true]));
  Object.keys(saved).forEach((nodeId) => {
    if (nodeId in stored || keepScreen(nodeId)) next[nodeId] = saved[nodeId];
  });
  return next;
}

/**
 * The document a preacher reads — assembled on the spot from structure plus text.
 *
 * Nothing here is persisted. That is deliberate: the stored assembled string was the copy
 * that went stale, printed headings of deleted points, and had to be rebuilt by hand after
 * every edit.
 */
export function renderPlan(
  outline: SermonOutline | null | undefined,
  text: PlanTextMap,
  formatCell?: (nodeId: string, markdown: string) => string,
): CombinedPlan {
  const section = (key: SectionKey) => buildSectionOutlineMarkdown({
    orderedOutlinePoints: outline?.[key] ?? [],
    outlinePointsContentById: text,
    formatCell,
  });

  return {
    introduction: section("introduction"),
    main: section("main"),
    conclusion: section("conclusion"),
  };
}

/**
 * Assembles a whole sermon's plan, and NEVER lets an existing one vanish.
 *
 * A sermon written before per-node cells existed may hold only the assembled string for a
 * section, with nothing to assemble from. Building strictly from structure plus text would
 * hand such a section back empty — a plan that disappears the day this ships. So when a
 * section assembles to nothing and storage still holds text for it, the stored text is
 * shown exactly as it always was, until someone edits that section and it moves over.
 */
export function renderPlanWithFallback(
  sermon: Sermon | null | undefined,
  /** The text as it is ON SCREEN — includes edits not yet saved into the sermon. */
  liveText: PlanTextMap,
  reading = false,
): CombinedPlan {
  const assembled = renderPlan(sermon?.outline, liveText, reading ? legacyPlanCellFormatter(sermon) : undefined);
  if (!sermon?.plan && !sermon?.draft) return assembled;

  const withFallback = { ...assembled };
  SECTIONS.forEach((section) => {
    const fallback = legacySectionText(sermon, section, liveText);
    if (fallback) withFallback[section] = reading ? formatLegacyPlanHeadings(fallback) : fallback;
  });
  return withFallback;
}

/** Apply the old heading convention only to the exact text still read from an old field. */
export function legacyPlanCellFormatter(sermon: Sermon | null | undefined) {
  const legacy = readLegacyPlanText(sermon);
  return (id: string, markdown: string) => typeof sermon?.planText?.[id] !== "string" && markdown === legacy[id]
    ? formatLegacyPlanHeadings(markdown) : markdown;
}

export function renderPlanForReading(sermon: Sermon | null | undefined, liveText = readPlanText(sermon)): CombinedPlan {
  return renderPlanWithFallback(sermon, liveText, true);
}

/** Give Word the cell boundaries used by the reader for a section that contains raw tables. */
export function planExportCells(sermon: Sermon, liveText: PlanTextMap, plan: CombinedPlan): PlanData['exportCells'] {
  const cells: NonNullable<PlanData['exportCells']> = {};
  const formatCell = legacyPlanCellFormatter(sermon);
  for (const section of SECTIONS) {
    if (!/<table\b/i.test(plan[section]) || legacySectionText(sermon, section, liveText)) continue;
    cells[section] = buildSectionOutlineCells({
      orderedOutlinePoints: sermon.outline?.[section] ?? [],
      outlinePointsContentById: liveText,
      formatCell,
    });
  }
  return Object.keys(cells).length ? cells : undefined;
}

/**
 * Which sections actually have something WRITTEN in them.
 *
 * Not the same question as "is the assembled section non-empty": assembly prints the
 * structure's headings, so a section with points and no text still comes back full of text
 * and would answer yes to anything that just checked the string. Readiness to preach asked
 * exactly that and called an untouched plan ready.
 */
export function writtenSections(sermon: Sermon | null | undefined): Record<SectionKey, boolean> {
  const text = readPlanText(sermon);
  const live = liveNodeIds(sermon?.outline);
  const written = (section: SectionKey): boolean => {
    const nodeIds = (sermon?.outline?.[section] ?? []).flatMap((point) => (
      [point.id, ...((point.subPoints ?? []).map((sub) => sub.id))]
    ));
    if (nodeIds.some((id) => live.has(id) && (text[id] ?? "").trim() !== "")) return true;
    // An older sermon may hold only the assembled string for this section — see `hasWrittenPlan`.
    return legacySectionText(sermon, section, text) !== "";
  };
  return { introduction: written("introduction"), main: written("main"), conclusion: written("conclusion") };
}

/** For readers holding only a sermon — exports, menus, anything without editor state. */
export function renderPlanFromSermon(sermon: Sermon | null | undefined): CombinedPlan {
  return renderPlanWithFallback(sermon, readPlanText(sermon));
}

/**
 * Is anything written in this plan at all?
 *
 * Asked of the TEXT rather than of the stored document, because the stored document is on
 * its way out. Text belonging to nodes that no longer exist does not count as a plan — it
 * is debris, and answering "yes" on debris would put an empty screen in front of someone.
 */
export function hasWrittenPlan(sermon: Sermon | null | undefined): boolean {
  const text = readPlanText(sermon);
  const live = liveNodeIds(sermon?.outline);
  if (Object.entries(text).some(([nodeId, body]) => live.has(nodeId) && body.trim() !== "")) {
    return true;
  }

  // An older sermon may hold only the assembled string — see `renderPlanFromSermon`.
  // It still has a plan, and answering "no" would route someone away from it. Counted exactly as
  // the plan is drawn (`legacySectionText`): a section rewritten in cells, even emptied, no longer
  // stands on its old string, so neither "ready to preach" nor exports may count it.
  return SECTIONS.some((section) => legacySectionText(sermon, section, text) !== "");
}
