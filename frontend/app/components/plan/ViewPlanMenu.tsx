import { BookOpen, ChevronDown, ScrollText } from "lucide-react";
import React from "react";

import { useInPlaceList } from "@/hooks/useInPlaceList";
import { SERMON_SECTION_COLORS } from "@/utils/themeColors";
import { useTranslation } from "@locales/useTranslation";

import PlanSectionDialog, { type PlanSection } from './PlanSectionDialog';

interface ViewPlanMenuProps {
  combinedPlan: {
    introduction: string;
    main: string;
    conclusion: string;
  };
  onRequestPlanOverlay: (opener?: HTMLElement) => void;
}

/**
 * «View plan»: one part in a window, or the whole plan over the page. On a phone the button is as wide as «Preach» under
 * it (`PreachButton.tsx`), so its chevron stands in the same 44 px at the right edge, over that one's (the owner, 2026-12-27).
 */
const ViewPlanMenu: React.FC<ViewPlanMenuProps> = ({ combinedPlan, onRequestPlanOverlay }) => {
  const { t } = useTranslation();

  const [selectedSection, setSelectedSection] = React.useState<PlanSection | null>(null);
  const { open, setOpen, rootRef, triggerRef } = useInPlaceList();

  const openSectionModal = (section: PlanSection) => {
    setOpen(false);
    setSelectedSection(section);
  };
  const closeSectionModal = () => {
    setSelectedSection(null);
    triggerRef.current?.focus();
  };

  return (
    <>
      <div className="relative w-full sm:w-auto" ref={rootRef}>
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center justify-center gap-2 whitespace-nowrap py-1.5 pl-4 pr-[3.75rem] text-sm sm:pr-4 font-medium rounded-md transition-colors bg-blue-600 text-white hover:bg-blue-700 w-full sm:w-auto"
        >
          <BookOpen className="h-6 w-6" />
          {t("plan.viewPlan") || "View Plan"}
          <ChevronDown className="absolute right-3.5 h-4 w-4 sm:static sm:ml-1" />
        </button>
      
      {open && (
        <div className="absolute top-full left-0 mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md shadow-lg z-30 min-w-[180px]">
          <button 
            className={`w-full text-left px-4 py-2 ${SERMON_SECTION_COLORS.introduction.hover} dark:${SERMON_SECTION_COLORS.introduction.darkHover} ${SERMON_SECTION_COLORS.introduction.text} dark:${SERMON_SECTION_COLORS.introduction.darkText} flex items-center`}
            onClick={() => openSectionModal('introduction')}
          >
            <div className="w-3 h-3 rounded-full mr-2" style={{ backgroundColor: SERMON_SECTION_COLORS.introduction.base }}></div>
            {t("sections.introduction")}
          </button>
          
          <button 
            className={`w-full text-left px-4 py-2 ${SERMON_SECTION_COLORS.mainPart.hover} dark:${SERMON_SECTION_COLORS.mainPart.darkHover} ${SERMON_SECTION_COLORS.mainPart.text} dark:${SERMON_SECTION_COLORS.mainPart.darkText} flex items-center`}
            onClick={() => openSectionModal('main')}
          >
            <div className="w-3 h-3 rounded-full mr-2" style={{ backgroundColor: SERMON_SECTION_COLORS.mainPart.base }}></div>
            {t("sections.main")}
          </button>
          
          <button 
            className={`w-full text-left px-4 py-2 ${SERMON_SECTION_COLORS.conclusion.hover} dark:${SERMON_SECTION_COLORS.conclusion.darkHover} ${SERMON_SECTION_COLORS.conclusion.text} dark:${SERMON_SECTION_COLORS.conclusion.darkText} flex items-center`}
            onClick={() => openSectionModal('conclusion')}
          >
            <div className="w-3 h-3 rounded-full mr-2" style={{ backgroundColor: SERMON_SECTION_COLORS.conclusion.base }}></div>
            {t("sections.conclusion")}
          </button>
          
          <div className="border-t border-gray-200 dark:border-gray-700 my-1"></div>
          
          <button 
            className="w-full text-left px-4 py-2 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-300 flex items-center"
            onClick={() => {
              setOpen(false);
              onRequestPlanOverlay(triggerRef.current ?? undefined);
            }}
          >
            <ScrollText className="h-8 w-8 mr-2" />
            {t("plan.viewFullPlan") || "Full Plan"}
          </button>
        </div>
      )}
      </div>
    {selectedSection && (
      <PlanSectionDialog section={selectedSection} markdown={combinedPlan[selectedSection]} onClose={closeSectionModal} />
    )}
    </>
  );
};

export default ViewPlanMenu; 
