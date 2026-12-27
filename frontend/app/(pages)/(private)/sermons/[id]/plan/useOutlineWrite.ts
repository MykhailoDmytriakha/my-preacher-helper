import { useCallback, useEffect, useRef, type RefObject } from "react";
import { toast } from "sonner";

import { debugLog } from "@/utils/debugMode";
import { normalizeCapitalizedTitle } from "@/utils/textNormalization";
import { writeFailureTranslationKey } from "@/utils/writeRecovery";

import { usePlanWriter } from "./planWriter";

import type { Sermon, SermonOutline, SermonPoint } from "@/models/models";

/** The same change over the points of every section. */
export const mapPoints = (
  outline: SermonOutline,
  change: (points: SermonPoint[]) => SermonPoint[]
): SermonOutline => ({
  introduction: change(outline.introduction ?? []),
  main: change(outline.main ?? []),
  conclusion: change(outline.conclusion ?? []),
});

/**
 * THE SKELETON, WRITTEN FROM A PLAN SCREEN — one writer for both editors. The names of the points are the names in the
 * structure: written here, they stand everywhere the point is shown, and neither its text nor its thoughts are touched.
 */
export function useOutlineWrite(sermonId: string | undefined, sermonRef: RefObject<Sermon | null>, t: (key: string) => string) {
  const planWriter = usePlanWriter();
  /**
   * The skeleton this screen OPENED with. `updateSermonOutline` merges against it by point
   * id, which is what lets a point added on a phone survive a save from a laptop that never
   * saw it. Only an answered local outline edit may advance it.
   */
  const confirmedOutlineRef = useRef<SermonOutline | null | undefined>(undefined);
  useEffect(() => {
    confirmedOutlineRef.current = undefined;
  }, [sermonId]);

  /** Returns whether the skeleton actually reached storage — deletions need the answer. */
  const persistOutline = useCallback(async (nextOutline: SermonOutline): Promise<boolean> => {
    const currentSermon = sermonRef.current;
    if (!currentSermon) return false;

    if (confirmedOutlineRef.current === undefined) {
      confirmedOutlineRef.current = currentSermon.outline ?? null;
    }
    const baseOutline = confirmedOutlineRef.current;

    try {
      const saved = await planWriter.updateSermonOutline(currentSermon.id, nextOutline, baseOutline, "preferMine");
      if (saved) confirmedOutlineRef.current = saved;
      return true;
    } catch (error) {
      debugLog("Plan outline write failed", { sermonId: currentSermon.id, error });
      toast.error(t(writeFailureTranslationKey(error, "errors.failedToSaveOutline")));
      return false;
    }
  }, [planWriter, t]);

  /**
   * RENAMING BELONGS WHERE THE TEXT IS WRITTEN.
   *
   * A point's wording is refined while filling it in — that is when you discover what it is
   * actually about. Without this the only way to change a heading was to leave for the
   * structure editor and come back, which is why plans here carried headings their author had
   * already outgrown.
   *
   * An empty name is refused rather than stored: a nameless point is unreachable in every
   * list, and "I cleared the field" is never a request for that.
   */
  const renamePoint = useCallback((pointId: string, title: string) => {
    const text = normalizeCapitalizedTitle(title);
    const outline = sermonRef.current?.outline;
    if (!text || !outline) return;
    void persistOutline(mapPoints(outline, (points) => points.map((point) => (
      point.id === pointId ? { ...point, text } : point
    ))));
  }, [persistOutline]);

  const renameSubPoint = useCallback((pointId: string, subPointId: string, title: string) => {
    const text = normalizeCapitalizedTitle(title);
    const outline = sermonRef.current?.outline;
    if (!text || !outline) return;
    void persistOutline(mapPoints(outline, (points) => points.map((point) => (
      point.id === pointId
        ? {
            ...point,
            subPoints: (point.subPoints ?? []).map((sub) => (
              sub.id === subPointId ? { ...sub, text } : sub
            )),
          }
        : point
    ))));
  }, [persistOutline]);

  return { confirmedOutlineRef, persistOutline, renamePoint, renameSubPoint };
}
