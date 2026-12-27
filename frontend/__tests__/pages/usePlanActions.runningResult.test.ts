import React from "react";
import { act, renderHook } from "@testing-library/react";

import usePlanActions from "@/(pages)/(private)/sermons/[id]/plan/usePlanActions";
import { generatePlanPointContent } from "@/(pages)/(private)/sermons/[id]/plan/planApi";
import { beginPlanPointResult, planPointResultKey } from "@/(pages)/(private)/sermons/[id]/plan/planPointResult.client";
import { listPlanResultInbox } from "@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client";
import { PlanWriterContext } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";

import type { PlanOutlineLookup } from "@/(pages)/(private)/sermons/[id]/plan/planOutlineLookup";
import type { PlanWriter } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import type { Sermon } from "@/models/models";

const ALL_SHORT = { introduction: "memory", main: "memory", conclusion: "memory" } as const;

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock("@/(pages)/(private)/sermons/[id]/plan/planApi", () => ({ generatePlanPointContent: jest.fn() }));
jest.mock("@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client", () => ({
  ...jest.requireActual("@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client"),
  listPlanResultInbox: jest.fn(),
}));

/**
 * BUG-20261221-plan-result-left-running-asks-to-check-by-hand: he asked for a point, reloaded the page while the server
 * was still writing it, and the plan said «Ответ ещё обрабатывается. Попробуйте получить его через несколько секунд»
 * beside a «Проверить результат» button — nothing came until he pressed it. The screen waits for the answer itself.
 */
const point = { id: "p1", text: "One this way, another that way" };
const sermon = {
  id: "sermon-1", title: "Sermon", verse: "Isaiah 6:8", date: "2026-12-21", userId: "user-1",
  thoughts: [{ id: "th1", text: "A thought on the point", tags: [], date: "2026-12-21", outlinePointId: "p1" }],
  outline: { introduction: [point], main: [], conclusion: [] },
} as unknown as Sermon;
const outlineLookup = {
  byPointId: { p1: { section: "introduction", outlinePoint: point } },
  pointIdsBySection: { introduction: ["p1"], main: [], conclusion: [] },
  pointsBySection: { introduction: [point], main: [], conclusion: [] },
} as unknown as PlanOutlineLookup;
const writer: PlanWriter = {
  savePlanText: jest.fn().mockResolvedValue(undefined),
  stagePlanText: jest.fn().mockResolvedValue(undefined),
  savePlanMode: jest.fn().mockResolvedValue(undefined),
  initializePlanMode: jest.fn().mockResolvedValue(undefined),
  preparePlanMode: jest.fn(() => async () => undefined),
  updateThought: jest.fn(),
  captureOutlineUpdate: jest.fn().mockResolvedValue(undefined),
  removeSubPoint: jest.fn(),
  updateSermonOutline: jest.fn(),
};
const wrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(PlanWriterContext.Provider, { value: writer }, children);
const mockGenerate = generatePlanPointContent as jest.MockedFunction<typeof generatePlanPointContent>;
const stillWriting = () => Object.assign(new Error("Still running"), { code: "ai-result-pending", status: 504 });

/** What locks a point's cells and its Save while a request runs. */
const setGeneratingIds = jest.fn();
const open = () => renderHook(() => usePlanActions({
  sermon, planVolume: ALL_SHORT, outlineLookup, generatedContent: { p1: "" },
  t: (key: string) => key, setGeneratingIds, onGenerated: jest.fn(), onSaved: jest.fn(),
}), { wrapper });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  localStorage.clear();
  (listPlanResultInbox as jest.Mock).mockResolvedValue({ items: [], closed: [] });
});
afterEach(() => { jest.useRealTimers(); });

it("waits by itself for the answer the server is still writing when the plan opens — no press, no new paid request", async () => {
  // The request of the earlier visit: its identity was kept on the device before it was sent.
  const attempt = beginPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p1"), "memory")!;
  mockGenerate.mockRejectedValueOnce(stillWriting()).mockResolvedValueOnce({ content: "The words he asked for" });

  const view = open();
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  expect(mockGenerate).toHaveBeenCalledTimes(1);
  expect(view.result.current.unfinishedResults.p1).toMatchObject({ kind: "pending" });
  expect(view.result.current.waitingPointIds).toEqual({ p1: true });

  await act(async () => { await jest.advanceTimersByTimeAsync(5_000); });

  expect(mockGenerate).toHaveBeenCalledTimes(2);
  expect(mockGenerate.mock.calls.every(([, operation]) => operation.recoverOnly === true && operation.operationId === attempt.id)).toBe(true);
  expect(view.result.current.unfinishedResults.p1).toBeUndefined();
  expect(view.result.current.answerOffers).toMatchObject([{ pointId: "p1", kind: "ai", cells: { p1: "The words he asked for" } }]);
  // It came before his eyes, though the page was reloaded while it was being written: not a text he had left undecided.
  expect(view.result.current.answerOffers[0].fresh).toBe(true);
  expect(view.result.current.waitingPointIds).toEqual({});
  // The checks only ask for a stored answer that will be offered: they never lock his cells or his Save.
  expect(setGeneratingIds).not.toHaveBeenCalled();
});

it("asks a few more times when the server says it never got the request, then leaves continuing it to him", async () => {
  beginPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p1"), "memory");
  mockGenerate.mockRejectedValue(Object.assign(new Error("Receipt missing"), { code: "ai-result-not-started" }));

  const view = open();
  for (let turn = 0; turn < 8; turn += 1) await act(async () => { await jest.advanceTimersByTimeAsync(5_000); });

  // A request sent just before a reload may be registered a moment after the first check: three checks, all of them
  // only asking for the stored answer.
  expect(mockGenerate).toHaveBeenCalledTimes(3);
  expect(mockGenerate.mock.calls.every(([, operation]) => operation.recoverOnly === true)).toBe(true);
  expect(view.result.current.unfinishedResults.p1).toMatchObject({ kind: "pending", receiptMissing: true });
  expect(view.result.current.waitingPointIds).toEqual({});
});

it("says nothing under the point while his own request runs — the point's spinning button already says it", async () => {
  mockGenerate.mockReturnValue(new Promise(() => undefined));
  const view = open();
  act(() => { void view.result.current.generateSermonPointContent("p1"); });
  await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });

  expect(mockGenerate).toHaveBeenCalledTimes(1);
  expect(mockGenerate.mock.calls[0][1].recoverOnly).toBeFalsy();
  expect(view.result.current.unfinishedResults.p1).toBeUndefined();
  expect(view.result.current.answerOffers).toEqual([]);
  expect(view.result.current.waitingPointIds).toEqual({});
});
