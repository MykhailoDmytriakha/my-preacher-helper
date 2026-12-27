import { createHash } from "node:crypto";
import { TextEncoder as NodeTextEncoder } from "node:util";

import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import usePlanActions from "@/(pages)/(private)/sermons/[id]/plan/usePlanActions";
import { generatePlanPointContent } from "@/(pages)/(private)/sermons/[id]/plan/planApi";
import { listPlanResultInbox, queuedPlanInboxClosures } from "@/(pages)/(private)/sermons/[id]/plan/planResultInbox.client";
import { beginPlanPointResult, planPointResultKey, retainPlanPointResult, readPlanPointResult } from "@/(pages)/(private)/sermons/[id]/plan/planPointResult.client";
import { PlanWriterContext } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import { serializeContent } from "@/utils/contentFingerprint";
import { notePlanContextKey } from "@/utils/notePlan";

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
 * AN ANSWER OF THE AI WAITS IN ITS POINT UNTIL HE DECIDES (owner, 2026-12-21). It is never laid over words that stand;
 * taken, it is in the plan and saved by the same press; left, it is over; either way it does not come back
 * (BUG-20261221-plan-answer-offered-again-after-taken: it returned after a reload, after a discard and after a save).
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
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** The server's copy of an answer: what it was asked from, and the words. */
const kept = (id: string, pointId = "p2"): PlanInboxItem => ({
  id, startedAtMs: 1, state: "ready",
  value: { sermonId: sermon.id, mode: "thoughts", pointId, style: "memory",
    openingKey: digest(serializeContent({ [pointId]: "" })), contextKey: digest(notePlanContextKey(sermon, pointId)), content: answer },
});
const waiting = kept("came-after-he-left", "p3");

const onSaved = jest.fn();
const onGenerated = jest.fn();
type Page = { p2?: string; isWriting?: boolean; confirmed?: string };
/** The plan page as it opens; the point holds `p2` when it is given. */
const open = ({ p2 = "", isWriting = false }: Page = {}) => renderHook((props: Page) => usePlanActions({
  sermon, planVolume: ALL_SHORT, outlineLookup, generatedContent: { p2: props.p2 ?? "", p3: "" }, confirmedPlanText: { p2: props.confirmed ?? "" },
  t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated, onSaved, isWriting: () => Boolean(props.isWriting),
}), { wrapper, initialProps: { p2, isWriting } as Page });
type View = ReturnType<typeof open>;
const offerOf = (view: View, pointId = "p2") => view.result.current.answerOffers.find((offer) => offer.pointId === pointId);
const offersOf = (view: View, pointId = "p2") => view.result.current.answerOffers.filter((offer) => offer.pointId === pointId);
const closed = () => queuedPlanInboxClosures({ ownerId: sermon.userId, sermonId: sermon.id, mode: "thoughts" });
const ask = async (view: View) => {
  await waitFor(() => expect(mockInbox).toHaveBeenCalled());
  await act(async () => { await view.result.current.generateSermonPointContent("p2"); });
};

/** Opens the page again; the other point's waiting answer says the server's answers have been read. */
async function reopen(page?: Page) {
  const view = open(page);
  await waitFor(() => expect(offerOf(view, "p3")).toBeDefined());
  return view;
}

let previousSubtle: PropertyDescriptor | undefined;
const previousEncoder = globalThis.TextEncoder;
beforeEach(() => {
  jest.clearAllMocks();
  (writer.applyPlanProposal as jest.Mock).mockImplementation(takeAll);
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

it("puts an answer into an empty point and saves it at once, and does not offer it again after a reload", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  const first = open();
  await ask(first);

  expect(writer.applyPlanProposal).toHaveBeenCalledWith({ p2: answer }, { p2: "" }, expect.any(Function));
  expect(onSaved).toHaveBeenCalledWith({ outlinePointId: "p2", savedNodeIds: ["p2"], section: "introduction", sentText: { p2: answer } });
  expect(toast.success).toHaveBeenCalledWith("plan.contentGenerated");
  const operationId = mockGenerate.mock.calls[0][1].operationId;
  // The decision is kept for the server (sent now, or on the next opening if it cannot be reached).
  expect(closed()).toEqual([operationId]);
  first.unmount();

  mockInbox.mockResolvedValue({ items: [kept(operationId), waiting], closed: [] });
  const reopened = await reopen();
  expect(offerOf(reopened)).toBeUndefined();
});

it("never lays an answer over words that stand in the point: it waits there as an offer", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  const view = open({ p2: "My own words" });
  await ask(view);

  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(onGenerated).not.toHaveBeenCalled();
  expect(offerOf(view)).toMatchObject({ kind: "ai", cells: { p2: answer }, latest: true, fresh: true });
  expect(toast.success).toHaveBeenCalledWith("plan.versions.ready");
  expect(closed()).toEqual([]);
});

it("knows a text he has just asked for from the one he left undecided and found on coming back", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  const first = open({ p2: "My own words" });
  await ask(first);
  expect(offerOf(first)).toMatchObject({ fresh: true });
  const operationId = mockGenerate.mock.calls[0][1].operationId;
  first.unmount();

  mockInbox.mockResolvedValue({ items: [kept(operationId), waiting], closed: [] });
  const back = await reopen({ p2: "My own words" });
  expect(offerOf(back)).toMatchObject({ cells: { p2: answer }, fresh: false });
  // The answer another device was given waits the same way.
  expect(offerOf(back, "p3")).toMatchObject({ fresh: false });
});

it("leaves an empty point alone while it is open for writing", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  const view = open({ isWriting: true });
  await ask(view);

  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(offerOf(view)).toMatchObject({ cells: { p2: answer } });
});

it("says so and asks nothing when the AI offered the text that stands already, however it is typed", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  const view = open({ p2: "*Luke 15:18* — I will arise and go\n\n**Explanation:**\n\n- the son decides" });
  await ask(view);

  expect(toast.info).toHaveBeenCalledWith("plan.versions.same");
  expect(closed()).toEqual([mockGenerate.mock.calls[0][1].operationId]);
});

it("takes the text and saves it with one press, over exactly the words on the screen", async () => {
  mockInbox.mockResolvedValue({ items: [kept("left-after-departure"), waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });
  let laid: boolean | undefined;
  await act(async () => { laid = await view.result.current.takeText("p2", offerOf(view)!.cells, "plan.pointSaved"); });

  expect(laid).toBe(true);
  expect(writer.applyPlanProposal).toHaveBeenCalledWith({ p2: answer }, { p2: "My own words" }, expect.any(Function));
  expect(onGenerated).toHaveBeenCalledWith({ outlinePointId: "p2", cells: { p2: answer }, section: "introduction" });
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith("plan.pointSaved");
});

it("closes the answer on this device and on the server when he has decided about it", async () => {
  mockInbox.mockResolvedValue({ items: [kept("older"), { ...kept("newer"), startedAtMs: 2 }, waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });
  // Every one of them is a version to turn to, the newest first and in the order they were asked for.
  expect(offersOf(view).map(({ id }) => id)).toEqual(["newer", "older"]);
  expect(offersOf(view)[0].madeAtMs).toBeGreaterThan(offersOf(view)[1].madeAtMs!);
  await act(async () => { offersOf(view)[0].retire(["p2"]); });
  expect(closed()).toEqual(["newer"]);
  expect(offersOf(view).map(({ id }) => id)).toEqual(["older"]);

  await act(async () => { offersOf(view)[0].retire(["p2"]); });
  expect([...closed()].sort()).toEqual(["newer", "older"]);
  expect(offerOf(view)).toBeUndefined();
  expect(offerOf(view, "p3")).toBeDefined();
});

it("keeps the answer that waited beside the newer one he asked for: he may turn back to it", async () => {
  mockGenerate.mockResolvedValueOnce({ content: answer }).mockResolvedValueOnce({ content: "Another answer" });
  const view = open({ p2: "My own words" });
  await ask(view);
  await ask(view);

  expect(closed()).toEqual([]);
  const [first, second] = mockGenerate.mock.calls.map(([, { operationId }]) => operationId);
  expect(offersOf(view)).toMatchObject([
    { id: second, cells: { p2: "Another answer" }, fresh: true }, { id: first, cells: { p2: answer }, fresh: true },
  ]);
  expect(offersOf(view)[0].madeAtMs).toBeGreaterThan(offersOf(view)[1].madeAtMs!);
  // The device holds one request a point, and the page the ones before it: each is closed by its own name.
  await act(async () => { offersOf(view).forEach((offer) => offer.retire(["p2"])); });
  expect([...closed()].sort()).toEqual([first, second].sort());
  expect(offerOf(view)).toBeUndefined();
});

it("gives back the answer that waited when the request for a newer one fails for good", async () => {
  mockGenerate.mockResolvedValueOnce({ content: answer }).mockRejectedValueOnce(Object.assign(new Error("Refused"), { status: 422 }));
  const view = open({ p2: "My own words" });
  await ask(view);
  await ask(view);

  expect(toast.error).toHaveBeenCalledWith("errors.failedToGenerateContent");
  expect(offerOf(view)).toMatchObject({ cells: { p2: answer } });
  expect(closed()).toEqual([]);
});

it("does not bring back an answer he has decided about while the request for a newer one was running", async () => {
  let refuse!: (error: Error) => void;
  mockGenerate.mockResolvedValueOnce({ content: answer }).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  const view = open({ p2: "My own words" });
  await ask(view);
  let asking!: Promise<unknown>;
  await act(async () => { asking = view.result.current.generateSermonPointContent("p2"); });
  await act(async () => { offerOf(view)!.retire(["p2"]); });
  await act(async () => { refuse(Object.assign(new Error("Refused"), { status: 422 })); await asking; });

  expect(offerOf(view)).toBeUndefined();
  expect(readPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p2"))).toMatchObject({ kind: "failed" });
});

it("keeps the answer when it could not be laid into the point", async () => {
  mockGenerate.mockResolvedValue({ content: answer });
  (writer.applyPlanProposal as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error("Plan draft storage is unavailable")));
  const view = open();
  await ask(view);

  expect(closed()).toEqual([]);
  expect(offerOf(view)).toMatchObject({ cells: { p2: answer } });
});

it("keeps the answer when the point changed under the press, and says so", async () => {
  mockInbox.mockResolvedValue({ items: [kept("left-after-departure"), waiting], closed: [] });
  (writer.applyPlanProposal as jest.Mock).mockReturnValueOnce(null);
  const view = await reopen({ p2: "My own words" });
  let laid: boolean | undefined;
  await act(async () => { laid = await view.result.current.takeText("p2", offerOf(view)!.cells, "plan.pointSaved"); });

  expect(laid).toBe(false);
  expect(onSaved).not.toHaveBeenCalled();
  expect(toast.info).toHaveBeenCalledWith("plan.versions.changed");
});

it("does not close an answer whose words were laid but not saved; it is over when the server holds them", async () => {
  (writer.applyPlanProposal as jest.Mock).mockImplementationOnce((cells, _before, show) => {
    show?.(cells);
    return Promise.reject(Object.assign(new Error("Refused"), { status: 500 }));
  });
  mockGenerate.mockResolvedValue({ content: answer });
  const view = open();
  await ask(view);

  expect(onSaved).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalled();
  expect(closed()).toEqual([]);
  // They stand in the point as his unsaved text: the same words are not a second version of it.
  await act(async () => { view.rerender({ p2: answer }); });
  expect(offerOf(view)).toBeUndefined();
  await act(async () => { view.rerender({ p2: answer, confirmed: answer }); });
  expect(closed()).toEqual([mockGenerate.mock.calls[0][1].operationId]);
});

it("lays nothing into an empty point by itself while another answer waits there: he turns between the two", async () => {
  mockInbox.mockResolvedValue({ items: [kept("left-undecided"), waiting], closed: [] });
  mockGenerate.mockResolvedValue({ content: "Another answer" });
  const view = await reopen();
  await ask(view);

  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(offersOf(view).map(({ cells }) => cells.p2)).toEqual(["Another answer", answer]);
  expect(closed()).toEqual([]);
});

it("lays nothing into an emptied point while an answer of this visit still waits there, though the device keeps only the last one", async () => {
  mockGenerate.mockResolvedValueOnce({ content: answer }).mockResolvedValueOnce({ content: "Typed by hand" }).mockResolvedValueOnce({ content: "The third answer" });
  const view = open({ isWriting: true });
  await ask(view);
  await act(async () => { view.rerender({ p2: "Typed by hand" }); });
  // The second answer is word for word what stands: it is over at once, and the first one still waits.
  await ask(view);
  await act(async () => { view.rerender({ p2: "" }); });
  await ask(view);

  expect(writer.applyPlanProposal).not.toHaveBeenCalled();
  expect(offersOf(view).map(({ cells }) => cells.p2)).toEqual(["The third answer", answer]);
});

it("does not keep on the device an answer another device has closed, when the request for a newer one fails", async () => {
  let refuse!: (error: Error) => void;
  mockGenerate.mockResolvedValueOnce({ content: answer }).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  const view = open({ p2: "My own words" });
  await ask(view);
  let asking!: Promise<unknown>;
  await act(async () => { asking = view.result.current.generateSermonPointContent("p2"); });
  const [first] = mockGenerate.mock.calls.map(([, { operationId }]) => operationId);
  mockInbox.mockResolvedValue({ items: [], closed: [first] });
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect(offerOf(view)).toBeUndefined());
  await act(async () => { refuse(Object.assign(new Error("Refused"), { status: 422 })); await asking; });

  expect(readPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p2"))).toMatchObject({ kind: "failed" });
});

it("lets go of an earlier answer of this visit when another device has decided about it", async () => {
  mockGenerate.mockResolvedValueOnce({ content: answer }).mockResolvedValueOnce({ content: "Another answer" });
  const view = open({ p2: "My own words" });
  await ask(view);
  await ask(view);
  const [first, second] = mockGenerate.mock.calls.map(([, { operationId }]) => operationId);
  mockInbox.mockImplementation(async (_scope, _signal, known) => ({ items: [], closed: [first, second].filter((id) => known?.includes(id)) }));
  await act(async () => { window.dispatchEvent(new Event("online")); });

  await waitFor(() => expect(offersOf(view)).toEqual([]));
});

it("keeps the answer when a cell kept words typed while the text was being laid", async () => {
  const withSub = { ...point, subPoints: [{ id: "s1", text: "The older son", position: 1 }] };
  const lookup = { ...outlineLookup, byPointId: { ...outlineLookup.byPointId, p2: { section: "introduction", outlinePoint: withSub } } } as unknown as PlanOutlineLookup;
  mockGenerate.mockResolvedValue({ content: "### The older son\n\n- obeys outwardly", own: "- the father waits",
    groups: [{ subPointId: "s1", title: "The older son", text: "- obeys outwardly" }] });
  (writer.applyPlanProposal as jest.Mock).mockImplementationOnce((cells, _before, show) => { show?.({ p2: cells.p2 }); return Promise.resolve(false); });
  const view = renderHook(() => usePlanActions({
    sermon, planVolume: ALL_SHORT, outlineLookup: lookup, generatedContent: { p2: "", s1: "", p3: "" },
    t: (key: string) => key, setGeneratingIds: jest.fn(), onGenerated: jest.fn(), onSaved: jest.fn(),
  }), { wrapper });
  await waitFor(() => expect(mockInbox).toHaveBeenCalled());
  await act(async () => { await view.result.current.generateSermonPointContent("p2"); });

  expect(writer.applyPlanProposal).toHaveBeenCalledWith({ p2: "- the father waits", s1: "- obeys outwardly" }, { p2: "", s1: "" }, expect.any(Function));
  expect(closed()).toEqual([]);
});

it("leaves alone an answer that came to another tab while the press was being saved: he has not seen it", async () => {
  mockInbox.mockResolvedValue({ items: [kept("shown"), waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });
  const shown = offerOf(view)!;
  const key = planPointResultKey(sermon.userId, sermon.id, "p2");
  let finish!: (saved: boolean) => void;
  (writer.applyPlanProposal as jest.Mock).mockImplementationOnce((cells, _before, show) => {
    show?.(cells);
    return new Promise<boolean>((resolve) => { finish = resolve; });
  });
  let taking!: Promise<boolean>;
  act(() => { taking = view.result.current.takeText("p2", shown.cells, "plan.pointSaved"); });
  const next = beginPlanPointResult(key, "memory")!;
  act(() => { retainPlanPointResult(key, { ...next, kind: "ready", content: "An answer he has not seen" }, next); });
  await act(async () => { finish(true); if (await taking) shown.retire(["p2"]); });

  expect(closed()).toEqual(["shown"]);
  expect(offerOf(view)).toMatchObject({ cells: { p2: "An answer he has not seen" } });
});

it("closes the answer he sees when this device still holds its request as running: the page was reloaded meanwhile", async () => {
  const pending = beginPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p2"), "memory")!;
  mockGenerate.mockImplementation(() => new Promise(() => undefined));
  mockInbox.mockResolvedValue({ items: [kept(pending.id), waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });
  await act(async () => { offerOf(view)!.retire(["p2"]); });

  expect(closed()).toEqual([pending.id]);
});

it("does not take for fresh an answer that was finished while he was away, though this device still holds its request as running", async () => {
  const pending = beginPlanPointResult(planPointResultKey(sermon.userId, sermon.id, "p2"), "memory")!;
  // The first question of the opened page already brings the whole answer.
  mockGenerate.mockResolvedValue({ content: answer });
  mockInbox.mockResolvedValue({ items: [waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });
  await waitFor(() => expect(offerOf(view)).toBeDefined());

  expect(offerOf(view)).toMatchObject({ id: pending.id, cells: { p2: answer }, fresh: false });
});

it("takes for fresh an answer another device asked for when the server was still writing it before his eyes", async () => {
  const other = kept("written-elsewhere");
  mockInbox.mockResolvedValue({ items: [{ ...other, state: "pending" }, waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });
  expect(view.result.current.unfinishedResults.p2).toMatchObject({ id: other.id });
  mockInbox.mockResolvedValue({ items: [other, waiting], closed: [] });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await waitFor(() => expect(offerOf(view)).toBeDefined());

  expect(offerOf(view)).toMatchObject({ id: other.id, fresh: true });
});

it.each(["ready", "failed"] as const)("shows that another device is writing this point though a %s request of this one is left here", async (kind) => {
  const key = planPointResultKey(sermon.userId, sermon.id, "p2");
  const earlier = beginPlanPointResult(key, "memory")!;
  retainPlanPointResult(key, kind === "ready" ? { ...earlier, kind, content: "An earlier answer" } : { ...earlier, kind, message: "errors.failed" }, earlier);
  mockInbox.mockResolvedValue({ items: [{ ...kept("written-elsewhere"), startedAtMs: 2, state: "pending" }, waiting], closed: [] });
  const view = await reopen({ p2: "My own words" });

  expect(view.result.current.unfinishedResults.p2).toMatchObject({ id: "written-elsewhere", kind: "pending" });
  expect(offerOf(view)?.id).toBe(kind === "ready" ? earlier.id : undefined);
});
