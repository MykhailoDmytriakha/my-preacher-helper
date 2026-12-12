import type { PlanData } from "../../../utils/wordExport";

/**
 * THE ONE WAY A SERMON PLAN BECOMES A WORD FILE, for every door that offers it: the export row on
 * the sermon screens and the sermon card's «⋯» menu. The file is named from the sermon title.
 */
export async function exportPlanToWord({ planData, sermonTitle, focusedSection }: {
  planData: PlanData;
  sermonTitle: string;
  focusedSection?: string;
}): Promise<void> {
  const { exportToWord } = await import("../../../utils/wordExport");
  await exportToWord({
    data: planData,
    filename: `sermon-plan-${sermonTitle.replace(/[^a-zA-Zа-яА-Я0-9]/g, "-").toLowerCase()}.docx`,
    focusedSection,
  });
}
