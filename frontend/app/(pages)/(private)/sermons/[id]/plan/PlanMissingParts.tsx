import { useMemo } from "react";

import { planMissingParts } from "@/utils/planMissingParts";
import { NEUTRAL_CAPTION } from "@/utils/themeColors";

import { planNodesForPoint } from "./planNodes";

import type { SermonSectionKey } from "./types";
import type { SermonPoint } from "@/models/models";

interface PlanMissingPartsProps {
  section: SermonSectionKey;
  /** The points of the section, in order, and the one this line would stand beside. */
  points: SermonPoint[];
  point: SermonPoint;
  contentByNodeId: Record<string, string>;
  t: (key: string, options?: Record<string, unknown>) => string;
}

const SECTION_PHRASE: Partial<Record<SermonSectionKey, string>> = {
  introduction: "plan.missingParts.inIntroduction",
  conclusion: "plan.missingParts.inConclusion",
};

/**
 * «Примера нет · применения нет» — a quiet word beside a point of the plan while the preacher prepares. What is missing
 * is decided by `planMissingParts` from the text on screen. A point of the main part answers for itself; an introduction
 * and a conclusion are one movement, so the line stands once, beside their last point, when every point has its text.
 * It is a caption and not a button: the app writes no example for him.
 */
export default function PlanMissingParts({ section, points, point, contentByNodeId, t }: PlanMissingPartsProps) {
  const whole = section !== "main";
  const cells = (whole ? points : [point]).map((each) => planNodesForPoint(each).map((node) => contentByNodeId[node.id] ?? "").join("\n\n"));
  const stands = !whole || (points[points.length - 1]?.id === point.id && cells.every((cell) => cell.trim()));
  const text = stands ? cells.join("\n\n") : "";
  const missing = useMemo(() => planMissingParts(section, [text]), [section, text]);
  if (!missing.length) return null;

  const parts = missing.map((part) => t(`plan.missingParts.${part}`)).join(" · ");
  const phrase = SECTION_PHRASE[section];
  return (
    <p data-testid={`plan-missing-parts-${point.id}`} className={`mt-2 px-1 text-sm italic ${NEUTRAL_CAPTION}`}>
      {phrase ? t(phrase, { parts }) : parts}
    </p>
  );
}
