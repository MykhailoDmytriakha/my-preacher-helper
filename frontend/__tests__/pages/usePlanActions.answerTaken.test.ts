import { createHash } from "node:crypto";
import { TextEncoder as NodeTextEncoder } from "node:util";

import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";

import usePlanActions from "@/(pages)/(private)/sermons/[id]/plan/usePlanActions";
import { generatePlanPointContent } from "@/(pages)/(private)/sermons/[id]/plan/planApi";
import { listPlanResultInbox, queuedPlanInboxClosures } from "@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client";
import { PlanWriterContext } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import { serializeContent } from "@/utils/contentFingerprint";
import { notePlanContextKey } from "@/utils/notePlan";

import type { PlanOutlineLookup } from "@/(pages)/(private)/sermons/[id]/plan/planOutlineLookup";
import type { PlanWriter } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import type { Sermon } from "@/models/models";
import type { PlanInboxItem } from "@/utils/planResultOrigin";

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock("@/(pages)/(private)/sermons/[id]/plan/planApi", () => ({ generatePlanPointContent: jest.fn() }));
jest.mock("@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client", () => ({
  ...jest.requireActual("@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client"),
  listPlanResultInbox: jest.fn(),
}));

/**
 * BUG-20261221-plan-answer-offered-again-after-taken: he generated a point, did not save it and reloaded the page.
 * The words came back twice — as "Text from last time" (the unsaved draft) and as a fresh "Generated plan text" card —
 * and after he discarded the draft, or rewrote and saved the point, the same answer was offered again. An answer the
 * screen has laid into the cells is his unsaved text from then on; it is not an offer anywhere any more.
 */
const point = { id: "p2", text: "Monday a new life" };
/** A point whose answer came after he left and is still waiting for him: the anchor that the page has read the server. */
const other = { id: "p3", text: "Spiritual zeal" };
const sermon = {
  id: "sermon-1", title: "Sermon", verse: "Isaiah 6:8", date: "2026-12-21", userId: "user-1",
  thoughts: [
    { id: "th2", text: "A thought on the point", tags: [], date: "2026-12-21", outlinePointId: "p2" },
    { id: "th3", text: "A thought on the other point", tags: [], date: "2026-12-21", outlinePointId: "p3" },
  ],
  outline: { introduction: [point, other], main: [], conclusion: [] },
} as unknown as Sermon;
const outlineLookup = {
  byPointId: { p2: { section: "introduction", outlinePoint: point }, p3: { section: "introduction", outlinePoint: other } },
  pointIdsBySection: { introduction: ["p2", "p3"], main: [], conclusion: [] },
  pointsBySection: { introduction: [point, other], main: [], conclusion: [] },
} as unknown as PlanOutlineLookup;
const answer = "*Luke 15:18* — I will arise and go\n\n**Explanation:** the son decides";

/** The engine's draft: it lays every cell it was given and says which (`published`). */
const layAll = async (cells: Record<string, string>, _before: Record<string, string>, show?: (published: Record<string, string>) => void) => {
  show?.(cells);
};
const writer: PlanWriter = {
  savePlanText: jest.fn().mockResolvedValue(undefined),
  stagePlanText: jest.fn(layAll),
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
const mockInbox = listPlanResultInbox as jest.MockedFunction<typeof listPlanResultInbox>;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** The server's copy of an answer: what it was asked from, and the words. */
const kept = (id: string, pointId = "p2"): PlanInboxItem => ({
  id, startedAtMs: 1, state: "ready",
  value: { sermonId: sermon.id, mode: "thoughts", pointId, style: "memory",
    openingKey: digest(serializeContent({ [pointId]: "" })), contextKey: digest(notePlanContextKey(sermon, pointId)), content: answer },
});
const waiting = kept("came-after-he-left", "p3");

/** The plan page as it opens: the saved plan has nothing in the point yet (the answer was never saved). */
const open = () => renderHook(() => usePlanActions({
  sermon, planStyle: "memory", outlineLookup, generatedContent: { p2: "", p3: "" },
  t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated: jest.fn(), onSaved: jest.fn(),
}), { wrapper });

/** Opens the page again; the other point's waiting answer on the card says the server's answers have been read. */
async function reopen() {
  const view = open();
  await waitFor(() => expect(view.result.current.recoveredResults.p3).toMatchObject({ kind: "ready" }));
  return view;
}

let previousSubtle: PropertyDescriptor | undefined;
const previousEncoder = globalThis.TextEncoder;
beforeEach(() => {
  jest.clearAllMocks();
  (writer.stagePlanText as jest.Mock).mockImplementation(layAll);
  localStorage.clear();
  mockInbox.mockResolvedValue({ items: [], closed: [] });
  // The fingerprint of what the model was asked from is what puts an answer into the server's keeping; jsdom has neither
  // SubtleCrypto nor TextEncoder of its own.
  previousSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, "subtle");
  Object.defineProperty(globalThis.crypto, "subtle", {
    configurable: true,
    value: { digest: async (_algorithm: unknown, value: Uint8Array) => createHash("sha256").update(value).digest() },
  });
  globalThis.TextEncoder = NodeTextEncoder as unknown as typeof TextEncoder;
});
afterEach(() => {
  if (previousSubtle) Object.defineProperty(globalThis.crypto, "subtle", previousSubtle);
  else Reflect.deleteProperty(globalThis.crypto, "subtle");
  globalThis.TextEncoder = previousEncoder;
});

it("does not offer again, after a reload, an answer that was laid into the point when it arrived", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  const first = open();
  await waitFor(() => expect(mockInbox).toHaveBeenCalled());
  await act(async () => { await first.result.current.generateSermonPointContent("p2"); });
  expect(writer.stagePlanText).toHaveBeenCalledWith({ p2: answer }, { p2: "" }, expect.any(Function));
  const operationId = mockGenerate.mock.calls[0][1].operationId;
  // The decision is kept for the server (sent now, or on the next opening if it cannot be reached).
  expect(queuedPlanInboxClosures({ ownerId: sermon.userId, sermonId: sermon.id, mode: "thoughts" })).toEqual([operationId]);
  first.unmount();

  // Reloaded without saving: the server still lists the answer it kept for this request.
  mockInbox.mockResolvedValue({ items: [kept(operationId), waiting], closed: [] });
  const reopened = await reopen();

  expect(reopened.result.current.recoveredResults.p2).toBeUndefined();
});

it("does not offer again, after a reload, an answer taken with «Use this text»", async () => {
  mockInbox.mockResolvedValue({ items: [kept("left-after-departure"), waiting], closed: [] });
  const first = open();
  await waitFor(() => expect(first.result.current.recoveredResults.p2).toMatchObject({ kind: "ready", content: answer }));
  // Its fingerprint matches what the point holds, so the card lets him use it.
  await waitFor(() => expect((first.result.current.recoveredResults.p2 as { basisCheck?: string }).basisCheck).toBeUndefined());
  await act(async () => { await first.result.current.applyPointResult("p2", first.result.current.recoveredResults.p2); });
  expect(writer.stagePlanText).toHaveBeenCalledWith({ p2: answer }, { p2: "" }, expect.any(Function));
  expect(queuedPlanInboxClosures({ ownerId: sermon.userId, sermonId: sermon.id, mode: "thoughts" })).toEqual(["left-after-departure"]);
  first.unmount();

  const reopened = await reopen();

  expect(reopened.result.current.recoveredResults.p2).toBeUndefined();
});

it("keeps offering an answer that could not be laid into the point", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  (writer.stagePlanText as jest.Mock).mockRejectedValueOnce(new Error("Plan draft storage is unavailable"));
  const first = open();
  await waitFor(() => expect(mockInbox).toHaveBeenCalled());
  await act(async () => { await first.result.current.generateSermonPointContent("p2"); });
  const operationId = mockGenerate.mock.calls[0][1].operationId;
  first.unmount();

  mockInbox.mockResolvedValue({ items: [kept(operationId), waiting], closed: [] });
  const reopened = await reopen();
  expect(reopened.result.current.recoveredResults.p2).toMatchObject({ kind: "ready", content: answer });
});

it("keeps offering the answer when a cell kept words typed while the device stored the draft", async () => {
  const subPoint = { id: "s1", text: "The older son", position: 1 };
  const withSub = { ...point, subPoints: [subPoint] };
  const lookup = { ...outlineLookup, byPointId: { ...outlineLookup.byPointId, p2: { section: "introduction", outlinePoint: withSub } } } as unknown as PlanOutlineLookup;
  const grouped = { content: "### The older son\n\n- obeys outwardly", own: "- the father waits",
    groups: [{ subPointId: "s1", title: "The older son", text: "- obeys outwardly" }] };
  mockGenerate.mockResolvedValue(grouped);
  // The engine kept the sub-point's newer typing and laid only the point's own cell.
  (writer.stagePlanText as jest.Mock).mockImplementation(async (cells: Record<string, string>, _before: unknown, show?: (published: Record<string, string>) => void) => {
    show?.({ p2: cells.p2 });
  });
  const view = renderHook(() => usePlanActions({
    sermon, planStyle: "memory", outlineLookup: lookup, generatedContent: { p2: "", s1: "", p3: "" },
    t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated: jest.fn(), onSaved: jest.fn(),
  }), { wrapper });
  await waitFor(() => expect(mockInbox).toHaveBeenCalled());
  await act(async () => { await view.result.current.generateSermonPointContent("p2"); });

  expect(writer.stagePlanText).toHaveBeenCalledWith({ p2: "- the father waits", s1: "- obeys outwardly" }, { p2: "", s1: "" }, expect.any(Function));
  expect(queuedPlanInboxClosures({ ownerId: sermon.userId, sermonId: sermon.id, mode: "thoughts" })).toEqual([]);
});
