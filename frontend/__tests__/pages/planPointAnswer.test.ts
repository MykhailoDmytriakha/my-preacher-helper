import { answerOnScreen, carriedAnswer } from "@/(pages)/(private)/sermons/[id]/plan/planPointAnswer";

import type { SermonPoint } from "@/models/models";
import type { PlanInboxItem } from "@/utils/planResultOrigin";

const point: SermonPoint = { id: "p", text: "Point", subPoints: [
  { id: "a", text: "Faith", position: 1 }, { id: "b", text: "Hope", position: 2 },
] };
// Reworded headings: laid out by order — a then b.
const answer = { content: "### Trust\n- about faith\n\n### Waiting\n- about hope" };

describe("answerOnScreen", () => {
  it("finds an answer laid out by the sub-points of the point", () => {
    const laid = { p: "", a: "- about faith", b: "- about hope" };
    expect(answerOnScreen(laid, "p", point, answer)).toEqual(laid);
  });

  it("finds an answer the previous version left whole in the point's own cell", () => {
    expect(answerOnScreen({ p: answer.content }, "p", point, answer)).toEqual({ p: answer.content });
  });

  it("says no when the cells hold something else", () => {
    expect(answerOnScreen({ p: "", a: "- my own words" }, "p", point, answer)).toBeUndefined();
  });
});

describe("carriedAnswer", () => {
  const item = (id: string): PlanInboxItem => ({ id, startedAtMs: 1, state: "ready", value: {
    sermonId: "s", mode: "thoughts", pointId: "p", style: "memory", openingKey: "a".repeat(64), contextKey: "b".repeat(64), ...answer,
  } });
  const cells = { p: "", a: "- about faith", b: "- about hope" };

  it("names the server answer whose words a save of the point carries", () => {
    expect(carriedAnswer([item("op")], cells, "p", point)).toEqual({ id: "op", cells });
  });

  it("names none when the saved words are the person's own, or the answer is for another point", () => {
    expect(carriedAnswer([item("op")], { ...cells, b: "- my own hope" }, "p", point)).toBeUndefined();
    expect(carriedAnswer([item("op")], cells, "q", { ...point, id: "q" })).toBeUndefined();
    expect(carriedAnswer(undefined, cells, "p", point)).toBeUndefined();
  });
});
