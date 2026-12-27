import { createHash } from "node:crypto";
import { TextEncoder as NodeTextEncoder } from "node:util";

import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import usePlanActions from "@/(pages)/(private)/sermons/[id]/plan/usePlanActions";
import { generatePlanPointContent } from "@/(pages)/(private)/sermons/[id]/plan/planApi";
import { listPlanResultInbox } from "@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client";
import { PlanWriterContext } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import { planPointResultKey, retainPlanPointResult } from "@/(pages)/(private)/sermons/[id]/plan/planPointResult.client";
import { serializeContent } from "@/utils/contentFingerprint";
import { findDraftCopies } from "@/utils/durableDraft";
import { notePlanContextKey } from "@/utils/notePlan";

import { planInboxItem } from "@/utils/planResultOrigin";

import type { PlanOutlineLookup } from "@/(pages)/(private)/sermons/[id]/plan/planOutlineLookup";
import type { PlanWriter } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import type { Sermon } from "@/models/models";
import type { PlanInboxItem } from "@/utils/planResultOrigin";

const ALL_SHORT = { introduction: "memory", main: "memory", conclusion: "memory" } as const;

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock("@/(pages)/(private)/sermons/[id]/plan/planApi", () => ({ generatePlanPointContent: jest.fn() }));
jest.mock("@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client", () => ({
  ...jest.requireActual("@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client"),
  listPlanResultInbox: jest.fn(),
}));

/**
 * BUG-20261201-plan-subpoints-empty-beside-generated-point: a point with sub-points was generated whole into the
 * point's own cell, while each sub-point's cell said «Пока нет содержания». The answer is laid into the cells.
 */
const point = {
  id: "p1",
  text: "Testimonies",
  subPoints: [{ id: "s1", text: "First", position: 1 }, { id: "s2", text: "Second", position: 2 }],
};
const other = { id: "p2", text: "Other point" };
const sermon = {
  id: "sermon-1", title: "Sermon", verse: "John 3:16", date: "2026-12-01", userId: "user-1",
  thoughts: [
    { id: "th1", text: "Thought on the first", tags: [], date: "2026-12-01", outlinePointId: "p1", subPointId: "s1" },
    { id: "th2", text: "Thought on the other", tags: [], date: "2026-12-01", outlinePointId: "p2" },
  ],
  outline: { introduction: [point, other], main: [], conclusion: [] },
} as unknown as Sermon;
const outlineLookup = {
  byPointId: {
    p1: { section: "introduction", outlinePoint: point },
    p2: { section: "introduction", outlinePoint: other },
  },
  pointIdsBySection: { introduction: ["p1", "p2"], main: [], conclusion: [] },
  pointsBySection: { introduction: [point, other], main: [], conclusion: [] },
} as unknown as PlanOutlineLookup;

const generated = "**→ the route**\n\n### First\n- first cue\n\n### Second\n- second cue";
const laidOut = { p1: "**→ the route**", s1: "- first cue", s2: "- second cue" };

/** The engine's save of a taken text: it lays every cell it was given, says which, and the server confirms them. */
const takeAll = (cells: Record<string, string>, _before: Record<string, string>, show?: (published: Record<string, string>) => void) => {
  show?.(cells);
  return Promise.resolve(true);
};
const writer: PlanWriter = {
  savePlanText: jest.fn().mockResolvedValue(undefined),
  stagePlanText: jest.fn().mockResolvedValue(undefined),
  applyPlanProposal: jest.fn(takeAll),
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

const ready = (id: string, pointId: string, content: string): PlanInboxItem => ({
  id, startedAtMs: 1, state: "ready",
  value: { sermonId: sermon.id, mode: "thoughts", pointId, style: "memory", openingKey: "a".repeat(64), contextKey: "b".repeat(64), content },
});

type Props = { generatedContent: Record<string, string>; outlineLookup?: PlanOutlineLookup };
function open(generatedContent: Record<string, string>, onGenerated = jest.fn()) {
  return renderHook((props: Props) => usePlanActions({
    sermon, planVolume: ALL_SHORT, outlineLookup: props.outlineLookup ?? outlineLookup, generatedContent: props.generatedContent,
    t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated, onSaved: jest.fn(),
  }), { wrapper, initialProps: { generatedContent } as Props });
}

const offerOf = (view: { result: { current: ReturnType<typeof usePlanActions> } }, pointId = "p1") =>
  view.result.current.answerOffers.find((offer) => offer.pointId === pointId);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockInbox.mockResolvedValue({ items: [], closed: [] });
});

it("lays a generated point into its own cell and each sub-point's cell, guarding every one of them", async () => {
  mockGenerate.mockResolvedValue({ content: generated });
  const onGenerated = jest.fn();
  const view = open({}, onGenerated);

  await act(async () => { await view.result.current.generateSermonPointContent("p1"); });

  expect(writer.applyPlanProposal).toHaveBeenCalledWith(laidOut, { p1: "", s1: "", s2: "" }, expect.any(Function));
  expect(onGenerated).toHaveBeenCalledWith({ outlinePointId: "p1", cells: laidOut, section: "introduction" });
});

it("offers the answer by the cells it would go into when any cell of the point has words", async () => {
  mockGenerate.mockResolvedValue({ content: generated });
  const view = open({ s2: "My own words on the second" });

  await act(async () => { await view.result.current.generateSermonPointContent("p1"); });

  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(offerOf(view)).toMatchObject({ kind: "ai", cells: laidOut, latest: true });
});

/**
 * Two sub-points called the same: the words of the second went to the first, over what he had written there by hand.
 */
describe("two sub-points with one title", () => {
  const twins = { ...point, subPoints: [{ id: "s1", text: "Forgiveness", position: 1 }, { id: "s2", text: "Forgiveness", position: 2 }] };
  const lookup = { ...outlineLookup, byPointId: { ...outlineLookup.byPointId, p1: { section: "introduction", outlinePoint: twins } } } as unknown as PlanOutlineLookup;
  const answer = { content: "### Forgiveness\n\nGod forgives today", groups: [{ subPointId: "s2", title: "Forgiveness", text: "God forgives today" }] };
  const handwriting = { p1: "", s1: "My own words on the first" };
  const cells = { p1: "", s2: "God forgives today" };

  it("offers a new answer only for the cell of the sub-point it speaks for", async () => {
    mockGenerate.mockResolvedValue(answer);
    const view = renderHook(() => usePlanActions({
      sermon, planVolume: ALL_SHORT, outlineLookup: lookup, generatedContent: handwriting,
      t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated: jest.fn(), onSaved: jest.fn(),
    }), { wrapper });

    await act(async () => { await view.result.current.generateSermonPointContent("p1"); });
    expect(offerOf(view)?.cells).toEqual(cells);
    await act(async () => { await view.result.current.takeText("p1", { s2: cells.s2 }, "plan.pointSaved"); });

    // His words on the first are not part of the write at all.
    expect(writer.applyPlanProposal).toHaveBeenCalledWith({ s2: "God forgives today" }, { s2: "" }, expect.any(Function));
  });

  it("offers an answer kept for later for the same cell, from the device and from the server", async () => {
    retainPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p1"), { id: "kept", kind: "ready", style: "memory", ...answer });
    const view = renderHook(() => usePlanActions({
      sermon, planVolume: ALL_SHORT, outlineLookup: lookup, generatedContent: handwriting,
      t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated: jest.fn(), onSaved: jest.fn(),
    }), { wrapper });
    await waitFor(() => expect(offerOf(view)?.cells).toEqual(cells));

    const kept = ready("server", "p1", answer.content);
    const item = planInboxItem.parse({ ...kept, value: { ...kept.value, groups: answer.groups } });
    expect(item.state === "ready" && item.value.mode === "thoughts" && item.value.groups).toEqual(answer.groups);
  });
});

it("does not lay the answer over a sub-point written while it was being generated", async () => {
  let answer!: (value: { content: string }) => void;
  mockGenerate.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const onGenerated = jest.fn();
  const view = open({ p1: "" }, onGenerated);
  let request!: Promise<unknown>;
  act(() => { request = view.result.current.generateSermonPointContent("p1"); });
  await waitFor(() => expect(mockGenerate).toHaveBeenCalled());

  view.rerender({ generatedContent: { p1: "", s2: "Typed while waiting" } });
  await act(async () => { answer({ content: generated }); await request; });

  expect(toast.success).toHaveBeenCalledWith("plan.versions.ready");
  expect(offerOf(view)).toMatchObject({ cells: laidOut });
  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(onGenerated).not.toHaveBeenCalled();
});

it("treats a laid-out answer on screen as taken: no second offer, and the next generation is not held back", async () => {
  mockInbox.mockResolvedValue({ items: [ready("taken", "p1", generated), ready("waiting", "p2", "Words for the other")], closed: [] });
  mockGenerate.mockResolvedValue({ content: generated });
  const view = open(laidOut);

  await waitFor(() => expect(offerOf(view, "p2")).toBeDefined());
  expect(offerOf(view)).toBeUndefined();

  await act(async () => { await view.result.current.generateSermonPointContent("p1"); });
  expect(mockGenerate).toHaveBeenCalledTimes(1);
});

it("closes the server copy of a saved laid-out answer only once every one of its cells is confirmed", async () => {
  mockInbox.mockResolvedValue({ items: [ready("taken", "p1", generated)], closed: [] });
  const view = open(laidOut);
  await waitFor(() => expect(mockInbox).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });

  await act(async () => { await view.result.current.saveSermonPoint("p1", laidOut, "introduction"); });

  expect(writer.savePlanText).toHaveBeenCalledWith(sermon.id, laidOut, [], expect.anything());
  expect(findDraftCopies(sermon.userId, sermon.id, "plan-result-confirmation-thoughts").map(copy => copy.value))
    .toEqual([{ id: "taken", cells: laidOut }]);
});

it("does not lay the answer over words typed while the saved answers were still loading", async () => {
  const list = deferred<{ items: PlanInboxItem[]; closed: string[] }>();
  mockInbox.mockReturnValueOnce(list.promise);
  mockGenerate.mockResolvedValue({ content: generated });
  const onGenerated = jest.fn();
  const view = open({ p1: "" }, onGenerated);
  let request!: Promise<unknown>;
  act(() => { request = view.result.current.generateSermonPointContent("p1"); });

  view.rerender({ generatedContent: { p1: "", s1: "Typed after asking" } });
  await act(async () => { list.resolve({ items: [], closed: [] }); await request; });

  expect(toast.success).toHaveBeenCalledWith("plan.versions.ready");
  expect(offerOf(view)).toMatchObject({ cells: laidOut });
  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(onGenerated).not.toHaveBeenCalled();
});

it("is not held back by typing in a sub-point the answer does not write", async () => {
  let answer!: (value: { content: string }) => void;
  mockGenerate.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const onGenerated = jest.fn();
  const view = open({ p1: "" }, onGenerated);
  let request!: Promise<unknown>;
  act(() => { request = view.result.current.generateSermonPointContent("p1"); });
  await waitFor(() => expect(mockGenerate).toHaveBeenCalled());

  view.rerender({ generatedContent: { p1: "", s2: "My own second" } });
  await act(async () => { answer({ content: "**→ the route**\n\n### First\n- first cue" }); await request; });

  const cells = { p1: "**→ the route**", s1: "- first cue" };
  expect(writer.applyPlanProposal).toHaveBeenCalledWith(cells, { p1: "", s1: "" }, expect.any(Function));
  expect(onGenerated).toHaveBeenCalledWith({ outlinePointId: "p1", cells, section: "introduction" });
});

it("lays reworded groups by the order the model was shown, though the sub-points were reordered meanwhile", async () => {
  let answer!: (value: { content: string }) => void;
  mockGenerate.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const onGenerated = jest.fn();
  const view = open({ p1: "" }, onGenerated);
  let request!: Promise<unknown>;
  act(() => { request = view.result.current.generateSermonPointContent("p1"); });
  await waitFor(() => expect(mockGenerate).toHaveBeenCalled());

  const reordered = { ...point, subPoints: [{ ...point.subPoints[0], position: 3 }, point.subPoints[1]] };
  const lookup = { ...outlineLookup, byPointId: { ...outlineLookup.byPointId, p1: { section: "introduction", outlinePoint: reordered } } };
  view.rerender({ generatedContent: { p1: "" }, outlineLookup: lookup as unknown as PlanOutlineLookup });
  await act(async () => { answer({ content: "### Trust\n- about the first\n\n### Waiting\n- about the second" }); await request; });

  expect(onGenerated).toHaveBeenCalledWith({
    outlinePointId: "p1", cells: { p1: "", s1: "- about the first", s2: "- about the second" }, section: "introduction",
  });
});

it("knows an answer the previous app version fingerprinted over the point's own cell alone for the later text", async () => {
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  const previousSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, "subtle");
  Object.defineProperty(globalThis.crypto, "subtle", {
    configurable: true,
    value: { digest: async (_algorithm: unknown, value: Uint8Array) => createHash("sha256").update(value).digest() },
  });
  // jsdom has no TextEncoder of its own: without one the fingerprint is never taken and every answer reads as changed.
  const previousEncoder = globalThis.TextEncoder;
  globalThis.TextEncoder = NodeTextEncoder as unknown as typeof TextEncoder;
  try {
    retainPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p1"), {
      id: "before-the-update", kind: "ready", style: "memory", content: generated,
      openingKey: digest(serializeContent({ p1: "An older generated text" })),
      contextKey: digest(notePlanContextKey(sermon, "p1")),
    });
    const view = open({ p1: "An older generated text" });
    await waitFor(() => expect(offerOf(view)).toMatchObject({ cells: laidOut, latest: true, outdated: false }));
  } finally {
    if (previousSubtle) Object.defineProperty(globalThis.crypto, "subtle", previousSubtle);
    else Reflect.deleteProperty(globalThis.crypto, "subtle");
    globalThis.TextEncoder = previousEncoder;
  }
});

it("treats an answer the previous version left whole in the point as on screen, and closes it by that shape", async () => {
  mockInbox.mockResolvedValue({ items: [ready("before-the-update", "p1", generated), ready("waiting", "p2", "Words for the other")], closed: [] });
  mockGenerate.mockResolvedValue({ content: generated });
  const view = open({ p1: generated });

  await waitFor(() => expect(offerOf(view, "p2")).toBeDefined());
  expect(offerOf(view)).toBeUndefined();

  await act(async () => { await view.result.current.saveSermonPoint("p1", { p1: generated }, "introduction"); });
  expect(findDraftCopies(sermon.userId, sermon.id, "plan-result-confirmation-thoughts").map(copy => copy.value))
    .toEqual([{ id: "before-the-update", cells: { p1: generated } }]);
});

describe("a round of his edits", () => {
  const edit = { round: { text: "Take the second out", rank: 2, parent: "round-1" }, cells: { p1: "", s1: "one", s2: "two" }, earlier: ["Begin with a question"] };

  it("is sent whole, offered beside his plan and told as a round with the cells it gives", async () => {
    mockGenerate.mockResolvedValue({ content: generated });
    const view = open({ s1: "one", s2: "two" });
    let answered: boolean | undefined;
    await act(async () => { answered = await view.result.current.generateSermonPointContent("p1", edit); });
    expect(answered).toBe(true);
    expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({ outlinePointId: "p1", edit }), expect.anything());
    expect(offerOf(view)).toMatchObject({ kind: "ai", cells: laidOut, fresh: true });
    expect(view.result.current.answeredEdits).toEqual([expect.objectContaining({ pointId: "p1", round: edit.round, cells: laidOut, own: true, id: offerOf(view)?.id })]);
  });

  it("is never laid by itself, also over a point that stands empty, and is a round also when the plan came back the same", async () => {
    mockGenerate.mockResolvedValue({ content: generated });
    const empty = open({});
    await act(async () => { await empty.result.current.generateSermonPointContent("p1", edit); });
    expect(writer.applyPlanProposal).not.toHaveBeenCalled();
    empty.unmount();
    localStorage.clear();
    const same = open(laidOut);
    await act(async () => { await same.result.current.generateSermonPointContent("p1", edit); });
    expect(offerOf(same)).toBeUndefined();
    expect(same.result.current.answeredEdits).toEqual([expect.objectContaining({ round: edit.round })]);
  });

  it("says when the request holds his words, and keeps them there when it fails over an answer that waited", async () => {
    mockGenerate.mockResolvedValueOnce({ content: generated }).mockRejectedValueOnce(Object.assign(new Error("no"), { status: 500, operationEnded: true }));
    const view = open({ s1: "one" });
    await act(async () => { await view.result.current.generateSermonPointContent("p1"); });
    const held = () => findDraftCopies(sermon.userId, sermon.id, "plan-point-generation").some(({ value }) => JSON.stringify(value).includes("Take the second out"));
    let heldWhenTaken = false;
    await act(async () => { await view.result.current.generateSermonPointContent("p1", edit, () => { heldWhenTaken = held(); }); });
    expect(heldWhenTaken).toBe(true);
    expect(view.result.current.unfinishedResults.p1).toMatchObject({ kind: "failed", edit });
    expect(offerOf(view)).toBeDefined();
  });

  it("needs no thoughts: it is said over the plan", async () => {
    mockGenerate.mockResolvedValue({ content: "new" });
    const bare = { ...sermon, thoughts: [] } as Sermon;
    const view = renderHook(() => usePlanActions({ sermon: bare, planVolume: ALL_SHORT, outlineLookup, generatedContent: { s1: "one" }, t: (key: string) => key,
      setGeneratingIds: jest.fn(), onGenerated: jest.fn(), onSaved: jest.fn() }), { wrapper });
    await act(async () => { await view.result.current.generateSermonPointContent("p1", edit); });
    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });

  it("tells that it did not work out, so his words come back into the field", async () => {
    mockGenerate.mockRejectedValue(Object.assign(new Error("no"), { status: 500, operationEnded: true }));
    const view = open({ s1: "one" });
    let answered: boolean | undefined;
    await act(async () => { answered = await view.result.current.generateSermonPointContent("p1", edit); });
    expect(answered).toBe(false);
    expect(view.result.current.unfinishedResults.p1).toMatchObject({ kind: "failed", edit });
  });

  it("cut by the clock keeps his words in the request: they do not come back while it may be answered", async () => {
    mockGenerate.mockRejectedValue(Object.assign(new Error("cut"), { status: 504, code: "AI_RESULT_PENDING" }));
    const view = open({ s1: "one" });
    let held: boolean | undefined;
    await act(async () => { held = await view.result.current.generateSermonPointContent("p1", edit); });
    expect(held).toBe(true);
    expect(view.result.current.unfinishedResults.p1).toMatchObject({ kind: "pending", edit });
  });

  it("found on another device keeps what he said", async () => {
    const item = ready("round-2", "p1", generated);
    mockInbox.mockResolvedValue({ items: [planInboxItem.parse({ ...item, value: { ...item.value, edit: edit.round } })], closed: [] });
    const view = open({ s1: "one" });
    await waitFor(() => expect(view.result.current.answeredEdits).toEqual([expect.objectContaining({ id: "round-2", round: edit.round, own: false })]));
  });
});
