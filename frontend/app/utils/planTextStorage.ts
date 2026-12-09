import type { Sermon, SermonOutline } from "@/models/models";

/** Node id → the text written under that node. */
export type PlanTextMap = Record<string, string>;

export const PLAN_TEXT_SECTIONS = ["introduction", "main", "conclusion"] as const;
type SectionKey = (typeof PLAN_TEXT_SECTIONS)[number];

export function planNodeIdsInSection(outline: SermonOutline | null | undefined, section: SectionKey): string[] {
  const points = outline?.[section];
  if (!Array.isArray(points)) return [];
  return points.flatMap(point => typeof point?.id === "string" ? [
    point.id,
    ...(Array.isArray(point.subPoints) ? point.subPoints.flatMap(sub => typeof sub?.id === "string" ? [sub.id] : []) : []),
  ] : []);
}

/**
 * Every node id the structure currently holds — points and sub-points alike. Assembly and
 * cleanup both need it: it is the definition of "text that still belongs to something".
 */
export function liveNodeIds(outline: SermonOutline | null | undefined): Set<string> {
  return new Set(PLAN_TEXT_SECTIONS.flatMap(section => planNodeIdsInSection(outline, section)));
}

/**
 * The plan's text, wherever it currently lives.
 *
 * `planText` wins when present. Otherwise the old per-section cells are read and flattened
 * into the same shape — a pure read, changing nothing in storage. A sermon therefore keeps
 * working untouched until the first save moves it over.
 */
export function readPlanText(sermon: Sermon | null | undefined): PlanTextMap {

  /**
   * MERGED, NOT CHOSEN — and this distinction is the whole safety of the transition.
   *
   * Preferring `planText` wholesale looked right and silently hid text: a sermon whose
   * section held two points, of which only one had been saved since, ends up with ONE key
   * in `planText`. Treating that as "the new shape is in charge" made the OTHER point
   * vanish from the editor, from reading, from preaching and from export — its text still
   * in storage, simply no longer looked at.
   *
   * So the old cells are the base and the new keys are laid over them: whatever has been
   * written under the new shape wins for its own node, and every node not yet moved keeps
   * showing what it always had. A sermon converges as it is used, and never loses sight of
   * anything on the way.
   */
  const collected = readLegacyPlanText(sermon);
  addPlanCells(collected, sermon?.planText);
  return { ...collected };
}

function addPlanCells(target: PlanTextMap, cells: unknown): void {
  if (!cells || typeof cells !== "object" || Array.isArray(cells)) return;
  for (const [nodeId, text] of Object.entries(cells)) {
    if (typeof text === "string") target[nodeId] = text;
  }
}

/** The earlier per-section cells are the only per-cell source of the legacy presentation. */
export function readLegacyPlanText(sermon: Sermon | null | undefined): PlanTextMap {
  const collected = Object.create(null) as PlanTextMap;
  const stored = sermon?.plan ?? sermon?.draft;
  if (stored) PLAN_TEXT_SECTIONS.forEach(section => addPlanCells(collected, stored[section]?.outlinePoints));
  return collected;
}

/**
 * PER SECTION, WHICHEVER OLD COPY ACTUALLY HOLDS TEXT — not a fixed winner.
 *
 * A sermon from before the split may hold both `plan` and `draft`, and they can each be
 * complete in different sections: one holds only the introduction, the working copy holds
 * all three. Choosing one document wholesale then dropped the other's sections on the
 * floor, which is a plan losing text in front of its author. Asking section by section
 * costs nothing and cannot lose anything, so the question "which one wins" stops existing.
 *
 * Where both hold this section, `plan` wins — it is the saved document and `draft` the
 * legacy field, as the export path has always said in words and as the repository does
 * when it hydrates `plan` from `plan` first. Two suites used to encode OPPOSITE orders
 * here because the two code paths never met; they meet now, and this is the order — and
 * the ONLY place it is decided: `hasWrittenPlan` once asked `plan ?? draft` wholesale and
 * `writtenSections` asked `draft ?? plan`, so an empty `plan` hid a written `draft` behind
 * the "not ready" screen (found 2026-10-03, BUG-20261002-sermon-read-only-copy-bare-page).
 * Whether that text is SHOWN is `legacySectionText`'s answer, and the predicates ask it too.
 */
function storedSectionOutline(sermon: Sermon | null | undefined, section: SectionKey): string {
  const fromPlan = sermon?.plan?.[section]?.outline ?? "";
  if (typeof fromPlan === "string" && fromPlan.trim()) return fromPlan;
  const fromDraft = sermon?.draft?.[section]?.outline;
  return typeof fromDraft === "string" ? fromDraft : "";
}

/**
 * The old whole-section text a section still stands on, or "" once the section lives in the
 * per-node shape. One rule for the assembled plan above and for the screens that show it on a
 * copy for reading (BUG-20261002-sermon-read-only-copy-bare-page).
 */
export function legacySectionText(
  sermon: Sermon | null | undefined,
  section: SectionKey,
  /** The text as it is ON SCREEN — includes edits not yet saved into the sermon. */
  liveText: PlanTextMap
): string {
  const fallback = storedSectionOutline(sermon, section);
  if (fallback.trim() === "") return "";

  // "Nothing to assemble from" means no NODE OF THIS SECTION holds text — not that the
  // assembly came out empty, because a bare structure still yields its headings.
  const nodeIds = planNodeIdsInSection(sermon?.outline, section);
  const sectionHasText = nodeIds.some((id) => (liveText[id] ?? "").trim() !== "");

  /**
   * A CLEARED CELL IS AN ANSWER, AND THE FALLBACK MUST NOT ARGUE WITH IT.
   *
   * The fallback exists for sections nobody has ever written under the new shape. Once a
   * node here has been WRITTEN — even written empty — this section is being maintained in
   * the new shape, and showing the old assembled string would undo the person's edit in
   * front of them: they clear a card, reload, and yesterday's paragraph is back.
   *
   * So an empty string counts as "written", while a node that was simply never touched
   * does not.
   */
  const sectionWasWritten = nodeIds.some((id) => (sermon?.planText ?? {})[id] !== undefined);

  return sectionHasText || sectionWasWritten ? "" : fallback;
}
