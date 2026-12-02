import type { SermonOutline, SermonPoint, SubPoint } from "@/models/models";

/**
 * A PLAN NODE is one cell of the outline a preacher writes into.
 *
 * The plan screen used to hold exactly one text per outline point, which forced anyone
 * preparing WITHOUT thoughts to keep the hierarchy in their head and type the sub-point
 * headings by hand. A sermon prepared as a conspectus is the opposite: the skeleton is
 * already there, detailed, and the work is filling it in cell by cell.
 *
 * So text is stored AT THE NODE — keyed by the point's id or the sub-point's id. The
 * stored shape does not change (`SermonContent.outlinePoints` is `Record<string, string>`
 * and ids are unique), but three things start working for free: renaming a sub-point
 * keeps its text, reordering carries the text along, and moving a sub-point to another
 * point moves what was written under it.
 */
export interface PlanNode {
  /** Key into `plan.<section>.outlinePoints` — the point's id or the sub-point's id. */
  id: string;
  /** Heading shown above the cell. Empty for the point's own cell: the card already names it. */
  heading: string;
  /**
   * Hierarchical number — "2" for a point, "2.1" for its first sub-point.
   *
   * The heading text alone cannot carry the level: a sub-point may be titled anything,
   * and on screen "Point B" nested under "Point A" read as another top-level point. The
   * number states the level regardless of what the preacher named things.
   */
  label: string;
  kind: "point" | "subPoint";
}

/** Sub-points in the order the preacher arranged them. */
export function orderedSubPoints(outlinePoint: SermonPoint): SubPoint[] {
  return [...(outlinePoint.subPoints ?? [])].sort((a, b) => a.position - b.position);
}

/**
 * The cells of one outline point, in reading order: the point's own cell first, then one
 * per sub-point. A point without sub-points yields a single cell — the plan screen then
 * looks exactly as it did before, which is the point: no "sub-point mode" to switch into.
 */
export function planNodesForPoint(outlinePoint: SermonPoint, pointIndex = 0): PlanNode[] {
  const pointLabel = String(pointIndex + 1);

  return [
    { id: outlinePoint.id, heading: "", label: pointLabel, kind: "point" },
    ...orderedSubPoints(outlinePoint).map<PlanNode>((subPoint, subPointIndex) => ({
      id: subPoint.id,
      heading: subPoint.text,
      label: `${pointLabel}.${subPointIndex + 1}`,
      kind: "subPoint",
    })),
  ];
}

/** Does this point hold any written text, in its own cell or in any sub-point cell? */
export function pointHasContent(
  outlinePoint: SermonPoint,
  contentByNodeId: Record<string, string>
): boolean {
  return planNodesForPoint(outlinePoint).some((node) => Boolean(contentByNodeId[node.id]?.trim()));
}

/**
 * What every cell of one point holds — its own and each sub-point's, empty where nothing is written. A generated
 * point is laid into all of them, so this is what a generation must find unchanged before its answer goes in.
 */
export function pointCellText(
  outlinePoint: SermonPoint,
  contentByNodeId: Record<string, string>
): Record<string, string> {
  return Object.fromEntries(planNodesForPoint(outlinePoint).map((node) => [node.id, contentByNodeId[node.id] ?? ""]));
}

/**
 * The cells an answer's opening fingerprint may stand for: all of the point's — and, when every sub-point cell the
 * answer writes is empty, the point's own cell alone, the only one an app before 2026-12-01 fingerprinted. Nothing
 * written there can be replaced, so such an answer still goes in after the update.
 */
export function answerOpenings(
  outlinePoint: SermonPoint,
  contentByNodeId: Record<string, string>,
  written: Record<string, string>
): Record<string, string>[] {
  const all = pointCellText(outlinePoint, contentByNodeId);
  const ownOnly = Object.keys(written).every((nodeId) => nodeId === outlinePoint.id || !all[nodeId]?.trim());
  return ownOnly && Object.keys(all).length > 1 ? [all, { [outlinePoint.id]: all[outlinePoint.id] }] : [all];
}

/**
 * Every cell's name as the preacher sees it — "2 · Point" for a point, "2.1 · Sub-point" for a
 * sub-point — so text offered back from a draft can say which card it belongs to.
 */
export function planNodeNames(outline: SermonOutline | null | undefined): Record<string, string> {
  const names: Record<string, string> = {};
  (["introduction", "main", "conclusion"] as const).forEach((section) => {
    (outline?.[section] ?? []).forEach((point, pointIndex) => {
      planNodesForPoint(point, pointIndex).forEach((node) => {
        names[node.id] = `${node.label} · ${node.kind === "point" ? point.text : node.heading}`;
      });
    });
  });
  return names;
}
