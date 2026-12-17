import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useCallback, useMemo, useRef } from "react";

import { isPreachingAddress } from "@/utils/preachingAddress";

import type { PlanViewMode } from "./types";

/** The address's mark of preaching from the thoughts. Beside `planView=preaching`, never instead of it: the offline shell, the
 *  page chrome and the breadcrumbs know preaching by that one. */
const PREACH_BY = "by";
const BY_THOUGHTS = "thoughts";

/**
 * WHETHER A PLAN SCREEN STANDS AS ITS COPY FOR READING — one rule for the AI plan and the hand-written plan.
 *
 * While device storage is silent a plan screen reads a copy, as its own tree: every switch between the copy and
 * the editor mounts the other one fresh, so nothing seeded from the copy reaches the editor. Preaching is the
 * exception. The pulpit view offers nothing to write, and its timer lives inside the screen: a fresh mount in the
 * middle of a sermon would start the clock again (BUG-20261215-manual-plan-preaching-timer-restarts). So while
 * the address says `planView=preaching` the screen stands as the editor, and storage answering changes nothing on it.
 */
export function usePlanScreenOnCopy(copyForReading: boolean): boolean {
  const preaching = isPreachingAddress(useSearchParams());
  return copyForReading && !preaching;
}

/**
 * Hook to manage plan view mode state via query parameters.
 * Supports: overlay, immersive, preaching — and preaching from the thoughts (`&by=thoughts`).
 */
export default function usePlanViewMode() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const planViewParam = searchParams.get("planView");

  const mode = useMemo<PlanViewMode | null>(() => {
    if (
      planViewParam === "overlay" ||
      planViewParam === "immersive" ||
      planViewParam === "preaching"
    ) {
      return planViewParam;
    }
    return null;
  }, [planViewParam]);

  const updateMode = useCallback(
    (newMode: PlanViewMode | null, { replace = true, byThoughts = false }: { replace?: boolean; byThoughts?: boolean } = {}) => {
      if (!pathname) return;

      const paramsCopy = new URLSearchParams(searchParams.toString());
      if (newMode) {
        paramsCopy.set("planView", newMode);
      } else {
        paramsCopy.delete("planView");
      }
      if (byThoughts) paramsCopy.set(PREACH_BY, BY_THOUGHTS);
      else paramsCopy.delete(PREACH_BY);

      const query = paramsCopy.toString();
      const targetUrl = query ? `${pathname}?${query}` : pathname;

      if (replace) {
        router.replace(targetUrl, { scroll: false });
      } else {
        router.push(targetUrl, { scroll: false });
      }
    },
    [pathname, router, searchParams]
  );

  const overlayReturnFocus = useRef<HTMLElement | null>(null);
  const openOverlay = useCallback((opener?: HTMLElement) => {
    overlayReturnFocus.current = opener ?? null;
    updateMode("overlay");
  }, [updateMode]);
  const openImmersive = useCallback(() => updateMode("immersive"), [updateMode]);
  const openPreaching = useCallback(
    () => updateMode("preaching", { replace: false }),
    [updateMode]
  );
  const openPreachingByThoughts = useCallback(
    () => updateMode("preaching", { replace: false, byThoughts: true }),
    [updateMode]
  );
  const close = useCallback(() => updateMode(null), [updateMode]);

  return {
    mode,
    openOverlay,
    overlayReturnFocus,
    openImmersive,
    openPreaching,
    openPreachingByThoughts,
    close,
    isOverlay: mode === "overlay",
    isImmersive: mode === "immersive",
    isPreaching: mode === "preaching",
    isByThoughts: mode === "preaching" && searchParams.get(PREACH_BY) === BY_THOUGHTS,
  };
}
