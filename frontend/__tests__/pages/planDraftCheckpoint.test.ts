import { savedPlanCells, showDirtyPlanCells, type DurablePlanState } from "@/(pages)/(private)/sermons/[id]/plan/planDraftCheckpoint";

const checkpoint = (over: Partial<DurablePlanState["checkpoint"]> = {}): DurablePlanState["checkpoint"] => ({
  confirmed: { resource: { collection: "sermons", id: "s" }, value: { planText: { p: "Saved words", q: "Other words" } } },
  draft: { planText: { p: "Typed now", q: "Other words" } }, planCellDrafts: { p: { text: "Typed now" } }, ...over,
});
/** What the open document shows: the words he has not saved are in it too. */
const stored = { p: "Typed now", q: "Other words" };

describe("the saved text of a cell", () => {
  it("is what the server holds while the words over it are not saved", () => {
    expect(savedPlanCells(stored, checkpoint())).toEqual({ p: "Saved words", q: "Other words" });
  });

  it("is what his last Save sent while the server has not answered, and the words typed since are not in it", () => {
    const pending = {
      first: { generation: 1, value: { planText: { p: "Sent first", q: "Other words" } } },
      second: { generation: 2, value: { planText: { p: "Sent last", q: "Other words" } } },
    };
    expect(savedPlanCells(stored, checkpoint({ pending })).p).toBe("Sent last");
    const sentAsTyped = checkpoint({ pending: { only: { generation: 1, value: { planText: { p: "Typed now" } } } } });
    expect(showDirtyPlanCells({}, sentAsTyped)).toEqual({ p: false });
    expect(savedPlanCells(stored, sentAsTyped)).toBe(stored);
  });

  it("is empty when nothing was saved in the cell, and the stored text itself when nothing is unsaved", () => {
    expect(savedPlanCells({ n: "Typed now" }, checkpoint({ planCellDrafts: { n: { text: "Typed now" } } }))).toEqual({ n: "" });
    expect(savedPlanCells(stored, checkpoint({ planCellDrafts: undefined }))).toBe(stored);
    expect(savedPlanCells(stored, undefined)).toBe(stored);
  });
});
