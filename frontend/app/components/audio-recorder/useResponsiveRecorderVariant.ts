import { useEffect, useMemo, useState } from "react";

import { pageMatches, watchPageMedia } from "@/utils/pageWidth";

import { MOBILE_MAX_WIDTH } from "./constants";

import type { RecorderVariant } from "./types";

const PHONE_QUERY = "(max-width: 767px)";

export function useResponsiveRecorderVariant(variant: RecorderVariant): RecorderVariant {
  const [isMobileView, setIsMobileView] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia === "function") {
      setIsMobileView(pageMatches(PHONE_QUERY));
      return watchPageMedia(PHONE_QUERY, setIsMobileView);
    }

    const checkIsMobile = () => {
      setIsMobileView(window.innerWidth <= MOBILE_MAX_WIDTH);
    };

    checkIsMobile();
    window.addEventListener("resize", checkIsMobile);

    return () => {
      window.removeEventListener("resize", checkIsMobile);
    };
  }, []);

  return useMemo<RecorderVariant>(() => {
    if (variant === "mini") {
      return "mini";
    }

    return isMobileView ? "mini" : "standard";
  }, [variant, isMobileView]);
}
