import { answerOnScreen, carriedAnswer } from "@/(pages)/(private)/sermons/[id]/plan/planPointAnswer";

import type { SermonPoint } from "@/models/models";
import type { PlanInboxItem } from "@/utils/planResultOrigin";

const point: SermonPoint = { id: "p", text: "Point", subPoints: [
  { id: "a", text: "Faith", position: 1 }, { id: "b", text: "Hope", position: 2 },
] };
// Reworded headings: laid out by order — a then b.
const answer = { content: "### Trust\n- about faith\n\n### Waiting\n- about hope" };

describe("answerOnScreen", () => {
  it("finds an answer by the cells it went into here, though the sub-points were swapped since", () => {
    const swapped = { ...point, subPoints: [{ ...point.subPoints![0], position: 3 }, point.subPoints![1]] };
    const applied = { p: "", a: "- about faith", b: "- about hope" };
    expect(answerOnScreen(applied, "p", swapped, answer)).toBeUndefined();
    expect(answerOnScreen(applied, "p", swapped, answer, applied)).toEqual(applied);
  });

  it("finds an answer the previous version left whole in the point's own cell", () => {
    expect(answerOnScreen({ p: answer.content }, "p", point, answer)).toEqual({ p: answer.content });
  });

  it("says no when the cells hold something else", () => {
    expect(answerOnScreen({ p: "", a: "- my own words" }, "p", point, answer)).toBeUndefined();
  });
});

describe("carriedAnswer", () => {
  const scope = Symbol("sermon");
  const item = (id: string): PlanInboxItem => ({ id, startedAtMs: 1, state: "ready", value: {
    sermonId: "s", mode: "thoughts", pointId: "p", style: "memory", openingKey: "a".repeat(64), contextKey: "b".repeat(64), ...answer,
  } });
  const cells = { p: "", a: "- about faith", b: "- about hope" };

  it("closes a server answer by the cells it was applied into here", () => {
    const applied = { id: "op", answer, cells, scope };
    const swapped = { ...point, subPoints: [{ ...point.subPoints![0], position: 3 }, point.subPoints![1]] };
    expect(carriedAnswer([item("op")], applied, scope, cells, "p", swapped)).toEqual({ id: "op", cells });
  });

  it("does not take an answer applied for another sermon", () => {
    const applied = { id: "op", answer, cells, scope: Symbol("other sermon") };
    const swapped = { ...point, subPoints: [{ ...point.subPoints![0], position: 3 }, point.subPoints![1]] };
    expect(carriedAnswer([], applied, scope, cells, "p", swapped)).toBeUndefined();
  });
});
