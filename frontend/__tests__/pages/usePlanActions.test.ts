import { createHash } from 'node:crypto';
import { TextEncoder as NodeTextEncoder } from 'node:util';

import React from "react";
import { act, renderHook as rtlRenderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import usePlanActions from "@/(pages)/(private)/sermons/[id]/plan/usePlanActions";
import { generatePlanPointContent } from "@/(pages)/(private)/sermons/[id]/plan/planApi";
import { withStatus } from "@/utils/aiTimeFailure";
import { dismissPlanPointResult, planPointResultKey, readPlanPointResult, retainPlanPointResult } from '@/(pages)/(private)/sermons/[id]/plan/planPointResult.client';
import { serializeContent } from '@/utils/contentFingerprint';
import { notePlanContextKey } from '@/utils/notePlan';
import { PlanWriterContext } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import type { PlanOutlineLookup } from "@/(pages)/(private)/sermons/[id]/plan/planOutlineLookup";
import type { PlanWriter } from "@/(pages)/(private)/sermons/[id]/plan/planWriter";
import { UsageCapReachedError } from "@/services/usageLimits";

const ALL_SHORT = { introduction: "memory", main: "memory", conclusion: "memory" } as const;

jest.mock("sonner", () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

jest.mock("@/(pages)/(private)/sermons/[id]/plan/planApi", () => ({
  generatePlanPointContent: jest.fn(),
}));

describe("usePlanActions", () => {
  const mockToast = toast as jest.Mocked<typeof toast>;
  const mockGeneratePlanPointContent = generatePlanPointContent as jest.MockedFunction<typeof generatePlanPointContent>;
  const mockSavePlanText = jest.fn();
  const mockPlanWriter: PlanWriter = {
    savePlanText: mockSavePlanText,
    stagePlanText: jest.fn().mockResolvedValue(undefined),
    // The engine's save of a taken text: it lays every cell it was given, says which, and the server confirms them.
    applyPlanProposal: jest.fn((cells: Record<string, string>, _before: Record<string, string>, show?: (published: Record<string, string>) => void) => {
      show?.(cells);
      return Promise.resolve(true);
    }),
    savePlanMode: jest.fn().mockResolvedValue(undefined),
    initializePlanMode: jest.fn().mockResolvedValue(undefined),
    preparePlanMode: jest.fn(() => async () => undefined),
    updateThought: jest.fn(),
    captureOutlineUpdate: jest.fn().mockResolvedValue(undefined),
    removeSubPoint: jest.fn(),
    updateSermonOutline: jest.fn(),
  };
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(PlanWriterContext.Provider, { value: mockPlanWriter }, children);
  const renderHook = <T,>(callback: () => T) => rtlRenderHook(callback, { wrapper });
  type GeneratingIds = Record<string, boolean>;

  const sermon = {
    id: "sermon-1",
    title: "Sermon",
    verse: "John 3:16",
    date: "2026-02-27",
    userId: "user-1",
    /**
     * THOUGHTS THAT ACTUALLY SIT ON THE POINTS.
     *
     * This fixture used to be `thoughts: []` — a shape the real server answers with
     * 400 "no thoughts associated with this outline point". The generate tests were
     * green while describing a sermon that could never generate anything; only the
     * client-side guard added later made the mismatch visible.
     */
    thoughts: [
      { id: "th1", text: "Thought on p1", tags: [], date: "2026-02-27", outlinePointId: "p1" },
      { id: "th2", text: "Thought on p2", tags: [], date: "2026-02-27", outlinePointId: "p2" },
    ],
    outline: {
      introduction: [
        { id: "p1", text: "Intro 1" },
        { id: "p2", text: "Intro 2" },
      ],
      main: [],
      conclusion: [],
    },
    plan: {
      introduction: {
        outline: "",
        outlinePoints: {
          p1: "Old intro 1",
          p2: "Old intro 2",
        },
      },
      main: { outline: "" },
      conclusion: { outline: "" },
    },
  };

  const outlineLookup = {
    byPointId: {
      p1: { section: "introduction" as const, outlinePoint: { id: "p1", text: "Intro 1" } },
      p2: { section: "introduction" as const, outlinePoint: { id: "p2", text: "Intro 2" } },
    },
    pointIdsBySection: {
      introduction: ["p1", "p2"],
      main: [],
      conclusion: [],
    },
    pointsBySection: {
      introduction: [
        { id: "p1", text: "Intro 1" },
        { id: "p2", text: "Intro 2" },
      ],
      main: [],
      conclusion: [],
    },
  };

  const t = (key: string, options?: Record<string, unknown>) => {
    if (key === "sections.introduction") return "Introduction";
    if (key === "plan.sectionSaved") return `Section saved: ${options?.section as string}`;
    return key;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  function createGeneratingIdsHarness(initial: GeneratingIds = {}) {
    let state = initial;
    const states: GeneratingIds[] = [];
    const setGeneratingIds = jest.fn((update: GeneratingIds | ((prev: GeneratingIds) => GeneratingIds)) => {
      state = typeof update === "function" ? update(state) : update;
      states.push(state);
    });

    return {
      setGeneratingIds,
      getState: () => state,
      getStates: () => states,
    };
  }

  it("asks for each part of the sermon at that part's own volume", async () => {
    mockGeneratePlanPointContent.mockResolvedValue({ content: "Words" });
    const lookup = {
      ...outlineLookup,
      byPointId: { p1: outlineLookup.byPointId.p1, p2: { ...outlineLookup.byPointId.p2, section: "main" as const } },
    };
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const { result } = renderHook(() => usePlanActions({
      sermon, planVolume: { introduction: "memory", main: "exegetical", conclusion: "narrative" }, outlineLookup: lookup,
      generatedContent: {}, t, setGeneratingIds, onGenerated: jest.fn(), onSaved: jest.fn(),
    }));

    await act(async () => { await result.current.generateSermonPointContent("p1"); });
    await act(async () => { await result.current.generateSermonPointContent("p2"); });

    expect(mockGeneratePlanPointContent.mock.calls.map(([request]) => [request.outlinePointId, request.style]))
      .toEqual([["p1", "memory"], ["p2", "exegetical"]]);
  });

  it("runs generate flow and triggers onGenerated callback", async () => {
    mockGeneratePlanPointContent.mockResolvedValue({ content: "Generated intro content" });

    const { setGeneratingIds, getStates } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.generateSermonPointContent("p1");
    });

    expect(getStates()).toEqual([{ p1: true }, {}]);
    expect(onGenerated).toHaveBeenCalledWith({
      outlinePointId: "p1",
      cells: { p1: "Generated intro content" },
      section: "introduction",
    });
    expect(mockToast.success).toHaveBeenCalledWith("plan.contentGenerated");
  });

  it("offers the paid result after leaving the plan before the reply", async () => {
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    let finish!: (value: { content: string }) => void;
    mockGeneratePlanPointContent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const open = () => renderHook(() => usePlanActions({
      sermon, planVolume: ALL_SHORT, outlineLookup, generatedContent: {},
      t, setGeneratingIds, onGenerated, onSaved: jest.fn(),
    }));
    const original = open();
    let request!: Promise<unknown>;
    act(() => { request = original.result.current.generateSermonPointContent("p1"); });
    original.unmount();
    await act(async () => { finish({ content: "Words generated after departure" }); await request; });
    const reopened = open();
    await waitFor(() => expect(reopened.result.current.answerOffers).toMatchObject([
      { pointId: "p1", kind: "ai", cells: { p1: "Words generated after departure" } },
    ]));
    expect(onGenerated).not.toHaveBeenCalled();
    expect(mockGeneratePlanPointContent).toHaveBeenCalledTimes(1);
    reopened.unmount();
  });

  it('retires the original local result when the offered answer carries server information', () => {
    const key = planPointResultKey(sermon.userId, sermon.id, 'p1');
    const ready = { id: 'matched-operation', kind: 'ready', style: 'memory', content: 'Stored model words' } as const;
    retainPlanPointResult(key, ready);

    dismissPlanPointResult(key, { ...ready, content: 'Different words' });
    expect(readPlanPointResult(key)).toEqual(ready);
    dismissPlanPointResult(key, { ...ready, inboxOrigin: {
      sermonId: sermon.id, mode: 'thoughts', pointId: 'p1', style: 'memory',
      openingKey: 'a'.repeat(64), contextKey: 'b'.repeat(64),
    } });
    expect(readPlanPointResult(key)).toBeUndefined();
  });

  it('does not call an answer the latest when the words it was asked from have changed since', async () => {
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const previousSubtle = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
    Object.defineProperty(globalThis.crypto, 'subtle', {
      configurable: true,
      value: { digest: async (_algorithm: unknown, value: Uint8Array) => createHash('sha256').update(value).digest() },
    });
    // jsdom has no TextEncoder: without one no fingerprint is taken, and "changed" would be reported for any words.
    const previousEncoder = globalThis.TextEncoder;
    globalThis.TextEncoder = NodeTextEncoder as unknown as typeof TextEncoder;
    const openOver = (words: string, thoughts = sermon.thoughts) => {
      localStorage.clear();
      retainPlanPointResult(planPointResultKey(sermon.userId, sermon.id, 'p1'), {
        id: 'same-browser-attempt', kind: 'ready', style: 'memory', content: 'Stored model words',
        openingKey: digest(serializeContent({ p1: 'The words sent to the model' })),
        contextKey: digest(notePlanContextKey(sermon, 'p1')),
      });
      return renderHook(() => usePlanActions({
        sermon: { ...sermon, thoughts }, planVolume: ALL_SHORT, outlineLookup, generatedContent: { p1: words },
        t, setGeneratingIds: createGeneratingIdsHarness().setGeneratingIds, onGenerated: jest.fn(), onSaved: jest.fn(),
      }));
    };
    try {
      const changed = openOver('My newer words');
      await waitFor(() => expect(changed.result.current.answerOffers).toMatchObject([{ latest: false, outdated: false }]));
      changed.unmount();
      const standing = openOver('The words sent to the model');
      await waitFor(() => expect(standing.result.current.answerOffers).toMatchObject([{ latest: true, outdated: false }]));
      standing.unmount();
      // A thought added since: the answer is still the later text, made from less than there is now.
      const outdated = openOver('The words sent to the model', [...sermon.thoughts,
        { id: 'th9', text: 'A thought added later', tags: [], date: '2026-02-28', outlinePointId: 'p1' }]);
      await waitFor(() => expect(outdated.result.current.answerOffers).toMatchObject([{ latest: true, outdated: true }]));
    } finally {
      if (previousSubtle) Object.defineProperty(globalThis.crypto, 'subtle', previousSubtle);
      else Reflect.deleteProperty(globalThis.crypto, 'subtle');
      globalThis.TextEncoder = previousEncoder;
    }
  });

  it("checks the original attempt after a lost response even if the style preference changed", async () => {
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    mockGeneratePlanPointContent.mockRejectedValueOnce(new TypeError("The connection closed"));
    const open = (volume: "memory" | "narrative") => renderHook(() => usePlanActions({
      sermon, planVolume: { introduction: volume, main: volume, conclusion: volume }, outlineLookup, generatedContent: { p1: "My current words" },
      t, setGeneratingIds, onGenerated, onSaved: jest.fn(),
    }));
    const original = open("memory");
    await act(async () => { await original.result.current.generateSermonPointContent("p1"); });
    const originalOptions = mockGeneratePlanPointContent.mock.calls[0][1];
    original.unmount();

    // Reopened, the screen asks for the stored answer by itself — nobody has to press "Check"
    // (BUG-20261221-plan-result-left-running-asks-to-check-by-hand).
    mockGeneratePlanPointContent.mockResolvedValueOnce({ content: "The original generated answer" });
    const reopened = open("narrative");
    await waitFor(() => expect(reopened.result.current.answerOffers).toHaveLength(1));

    expect(mockGeneratePlanPointContent).toHaveBeenCalledTimes(2);
    expect(mockGeneratePlanPointContent).toHaveBeenLastCalledWith(
      { sermonId: sermon.id, outlinePointId: "p1", style: "memory" },
      { ...originalOptions, recoverOnly: true },
    );
    expect(reopened.result.current.answerOffers).toMatchObject([{ pointId: "p1", cells: { p1: "The original generated answer" } }]);
    expect(onGenerated).not.toHaveBeenCalled();
  });

  it("keeps the original answer if a check reached the server before the original request and the point was removed", async () => {
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    let finish!: (value: { content: string }) => void;
    mockGeneratePlanPointContent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const open = (lookup: PlanOutlineLookup) => renderHook(() => usePlanActions({
      sermon, planVolume: ALL_SHORT, outlineLookup: lookup, generatedContent: {},
      t, setGeneratingIds, onGenerated, onSaved: jest.fn(),
    }));
    const original = open(outlineLookup);
    let request!: Promise<unknown>;
    act(() => { request = original.result.current.generateSermonPointContent("p1"); });
    original.unmount();

    // The reopened screen asks by itself and reaches the server before the original request.
    mockGeneratePlanPointContent.mockRejectedValueOnce(Object.assign(new Error("Receipt missing"), {
      code: "ai-result-not-started",
    }));
    const reopened = open({ ...outlineLookup, byPointId: { p2: outlineLookup.byPointId.p2 } });
    await waitFor(() => expect(reopened.result.current.unfinishedResults.p1).toMatchObject({ kind: "pending", receiptMissing: true }));

    await act(async () => { finish({ content: "Answer for the removed point" }); await request; });
    // No point to stand in: the words are only shown to copy or to let go.
    expect(reopened.result.current.answerOffers).toEqual([]);
    expect(reopened.result.current.detachedAnswers).toMatchObject([{ id: "p1", text: "Answer for the removed point" }]);
    expect(onGenerated).not.toHaveBeenCalled();
    await act(async () => { await reopened.result.current.detachedAnswers[0].discard?.(); });
    expect(reopened.result.current.detachedAnswers).toEqual([]);
  });

  it("resumes an unregistered generation using its original operation ID", async () => {
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    mockGeneratePlanPointContent.mockRejectedValueOnce(new Error("Request was interrupted"));
    const { result } = renderHook(() => usePlanActions({
      sermon, planVolume: ALL_SHORT, outlineLookup, generatedContent: {},
      t, setGeneratingIds, onGenerated, onSaved: jest.fn(),
    }));
    await act(async () => { await result.current.generateSermonPointContent("p1"); });
    const originalOptions = mockGeneratePlanPointContent.mock.calls[0][1];
    mockGeneratePlanPointContent.mockRejectedValueOnce(Object.assign(new Error("Receipt missing"), {
      code: "ai-result-not-started",
    }));
    await act(async () => { await result.current.recoverPointResult("p1"); });

    mockGeneratePlanPointContent.mockResolvedValueOnce({ content: "The continued generation" });
    await act(async () => { await result.current.recoverPointResult("p1", true); });
    expect(mockGeneratePlanPointContent).toHaveBeenLastCalledWith(
      { sermonId: sermon.id, outlinePointId: "p1", style: "memory" },
      { ...originalOptions, recoverOnly: false },
    );
    expect(result.current.answerOffers).toMatchObject([{ pointId: "p1", cells: { p1: "The continued generation" }, latest: true }]);
    expect(onGenerated).not.toHaveBeenCalled();
  });

  it("does not start a paid request if the identity cannot be stored", async () => {
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const denyStorage = jest.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    const { result } = renderHook(() => usePlanActions({
      sermon, planVolume: ALL_SHORT, outlineLookup, generatedContent: {},
      t, setGeneratingIds, onGenerated: jest.fn(), onSaved: jest.fn(),
    }));

    try {
      await act(async () => { await result.current.generateSermonPointContent("p1"); });
      expect(mockGeneratePlanPointContent).not.toHaveBeenCalled();
      expect(mockToast.error).toHaveBeenCalledWith("draftStorage.title");
    } finally {
      denyStorage.mockRestore();
    }
  });

  it.each(["edit", "edit and undo", "other point", "other sermon"])("checks %s before filling an empty point with a delayed answer", async change => {
    let finish!: (value: { content: string }) => void;
    mockGeneratePlanPointContent.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn(), onSaved = jest.fn();
    const initial = { currentSermon: sermon, generatedContent: { p1: "", p2: "Other" }, authoringVersion: 0 };
    const { result, rerender } = rtlRenderHook(({ currentSermon, generatedContent, authoringVersion }) => usePlanActions({
      sermon: currentSermon, planVolume: ALL_SHORT, outlineLookup, generatedContent,
      cellAuthoringVersion: (id: string) => id === "p1" ? authoringVersion : 0,
      t, setGeneratingIds, onGenerated, onSaved,
    }), { wrapper, initialProps: initial });
    let request!: Promise<unknown>;
    act(() => { request = result.current.generateSermonPointContent("p1"); });
    rerender({ currentSermon: change === "other sermon" ? { ...sermon, id: "different" } : sermon,
      generatedContent: { p1: change === "edit" ? "New manual words" : "", p2: change === "other point" ? "Other edited" : "Other" },
      authoringVersion: change === "edit" || change === "edit and undo" ? 1 : 0 });
    await act(async () => { finish({ content: "Late generated words" }); await request; });
    if (change === "other point") {
      expect(onGenerated).toHaveBeenCalledWith({ outlinePointId: "p1", cells: { p1: "Late generated words" }, section: "introduction" });
    } else {
      expect(onGenerated).not.toHaveBeenCalled();
      expect(mockPlanWriter.applyPlanProposal).not.toHaveBeenCalled();
      if (change === "other sermon") expect(mockToast.success).not.toHaveBeenCalled();
      else {
        expect(mockToast.success).toHaveBeenCalledWith("plan.versions.ready");
        expect(result.current.answerOffers).toMatchObject([{ pointId: "p1", cells: { p1: "Late generated words" } }]);
      }
    }
  });

  it("keeps the new sermon’s generation busy when an old response arrives for the same point id", async () => {
    const replies: Array<(value: { content: string }) => void> = [];
    mockGeneratePlanPointContent.mockImplementation(() => new Promise(resolve => { replies.push(resolve); }));
    const { setGeneratingIds, getState } = createGeneratingIdsHarness();
    const onGenerated = jest.fn(), onSaved = jest.fn();
    const { result, rerender } = rtlRenderHook((currentSermon: typeof sermon) => usePlanActions({
      sermon: currentSermon, planVolume: ALL_SHORT, outlineLookup, generatedContent: {},
      t, setGeneratingIds, onGenerated, onSaved,
    }), { wrapper, initialProps: sermon });
    let first!: Promise<unknown>, second!: Promise<unknown>;
    act(() => { first = result.current.generateSermonPointContent("p1"); });
    rerender({ ...sermon, id: "different" });
    expect(getState()).toEqual({});
    act(() => { second = result.current.generateSermonPointContent("p1"); });
    await act(async () => { replies[0]({ content: "Old sermon" }); await first; });
    expect(getState()).toEqual({ p1: true });
    expect(onGenerated).not.toHaveBeenCalled();
    await result.current.generateSermonPointContent("p1");
    expect(replies).toHaveLength(2);
    await act(async () => { replies[1]({ content: "New sermon" }); await second; });
    expect(getState()).toEqual({});
    expect(onGenerated).toHaveBeenCalledWith(expect.objectContaining({ cells: { p1: "New sermon" } }));
  });

  it("keeps parallel generate flows independent by point id", async () => {
    const deferredByPoint = new Map<string, {
      resolve: (value: { content: string }) => void;
      promise: Promise<{ content: string }>;
    }>();
    mockGeneratePlanPointContent.mockImplementation(({ outlinePointId }) => {
      let resolve!: (value: { content: string }) => void;
      const promise = new Promise<{ content: string }>((res) => {
        resolve = res;
      });
      deferredByPoint.set(outlinePointId, { resolve, promise });
      return promise;
    });

    const { setGeneratingIds, getState } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    let firstGenerate!: Promise<unknown>;
    let secondGenerate!: Promise<unknown>;
    await act(async () => {
      firstGenerate = result.current.generateSermonPointContent("p1");
      secondGenerate = result.current.generateSermonPointContent("p2");
    });

    expect(getState()).toEqual({ p1: true, p2: true });

    await act(async () => {
      deferredByPoint.get("p1")?.resolve({ content: "Generated p1" });
      await firstGenerate;
    });

    expect(getState()).toEqual({ p2: true });

    await act(async () => {
      deferredByPoint.get("p2")?.resolve({ content: "Generated p2" });
      await secondGenerate;
    });

    expect(getState()).toEqual({});
    expect(onGenerated).toHaveBeenCalledWith({
      outlinePointId: "p1",
      cells: { p1: "Generated p1" },
      section: "introduction",
    });
    expect(onGenerated).toHaveBeenCalledWith({
      outlinePointId: "p2",
      cells: { p2: "Generated p2" },
      section: "introduction",
    });
  });

  it("shows generate error toast when API call fails", async () => {
    mockGeneratePlanPointContent.mockRejectedValue(new Error("network fail"));

    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.generateSermonPointContent("p1");
    });

    expect(mockToast.error).toHaveBeenCalledWith("errors.failedToGenerateContent");
    expect(onGenerated).not.toHaveBeenCalled();
  });

  // A bare 504 (the function ceiling or a gateway) is said in words, not as a failed generation
  // (BUG-heavy AI prompts tail, .howto/raise-route-time-limit.md).
  it("says no answer came in time when the route answered a bare 504", async () => {
    mockGeneratePlanPointContent.mockRejectedValue(withStatus(new Error("Failed to generate content: 504"), 504));

    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.generateSermonPointContent("p1");
    });

    expect(mockToast.error).toHaveBeenCalledWith("errors.aiOutOfTime");
    expect(mockToast.error).not.toHaveBeenCalledWith("errors.failedToGenerateContent");
    expect(onGenerated).not.toHaveBeenCalled();
  });

  it("lets the global handler own usage-cap errors", async () => {
    mockGeneratePlanPointContent.mockRejectedValue(new UsageCapReachedError(
      "ai",
      110,
      100,
      110,
      "2026-08-01T00:00:00.000Z"
    ));

    const { setGeneratingIds, getState } = createGeneratingIdsHarness();
    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated: jest.fn(),
        onSaved: jest.fn(),
      })
    );

    await act(async () => {
      await result.current.generateSermonPointContent("p1");
    });

    expect(mockToast.error).not.toHaveBeenCalledWith("errors.failedToGenerateContent");
    expect(getState()).toEqual({});
  });

  it("shows not-found toast when outline point cannot be resolved", async () => {
    const { setGeneratingIds, getStates } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup: {
          ...outlineLookup,
          byPointId: {},
        },
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.generateSermonPointContent("missing-point");
    });

    expect(mockToast.error).toHaveBeenCalledWith("errors.outlinePointNotFound");
    expect(mockGeneratePlanPointContent).not.toHaveBeenCalled();
    expect(onGenerated).not.toHaveBeenCalled();
    expect(getStates()).toEqual([{ "missing-point": true }, {}]);
  });

  /**
   * AN EMPTY POINT IS NOT A BROKEN ONE.
   *
   * The server refuses a point with no thoughts (400), which used to reach the screen
   * as the generic "generation failed" — the wrong story on a plan being written by
   * hand. The hook answers first: an informational message, no request, no AI spent.
   */
  it("explains instead of failing when the point has no thoughts to generate from", async () => {
    const { setGeneratingIds, getStates } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon: { ...sermon, thoughts: [] } as typeof sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.generateSermonPointContent("p1");
    });

    expect(mockToast.info).toHaveBeenCalledWith("plan.noThoughtsToGenerate");
    expect(mockToast.error).not.toHaveBeenCalled();
    expect(mockGeneratePlanPointContent).not.toHaveBeenCalled();
    expect(onGenerated).not.toHaveBeenCalled();
    // The spinner still clears — an early return must not leave the button spinning.
    expect(getStates()).toEqual([{ p1: true }, {}]);
  });

  it("writes the point's cells as text and calls onSaved", async () => {
    mockSavePlanText.mockResolvedValue(undefined);

    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.saveSermonPoint("p1", { p1: "Updated intro 1" }, "introduction");
    });

    // The text goes out as node keys; the document is assembled when it is READ, so no
    // section markdown is built here any more and none travels to storage.
    expect(mockSavePlanText).toHaveBeenCalledWith(
      "sermon-1",
      { p1: "Updated intro 1" },
      [],
      expect.objectContaining({ userId: "user-1" })
    );
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        outlinePointId: "p1",
        section: "introduction",
        // What was actually sent travels back, so the screen can tell whether the text on
        // it still matches — a cell typed into mid-flight must NOT be marked saved.
        sentText: { p1: "Updated intro 1" },
      })
    );
    expect(mockToast.success).toHaveBeenCalledWith("plan.pointSaved");
  });

  it("shows save error toast when API request fails", async () => {
    mockSavePlanText.mockRejectedValue(new Error("save fail"));

    const { setGeneratingIds } = createGeneratingIdsHarness();
    const onGenerated = jest.fn();
    const onSaved = jest.fn();

    const { result } = renderHook(() =>
      usePlanActions({
        sermon,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds,
        onGenerated,
        onSaved,
      })
    );

    await act(async () => {
      await result.current.saveSermonPoint("p1", { p1: "Updated intro 1" }, "introduction");
    });

    expect(mockToast.error).toHaveBeenCalledWith("errors.failedToSavePoint");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("touches only the edited node, even when the sermon has no stored plan", async () => {
    mockSavePlanText.mockResolvedValue(undefined);
    const onSaved = jest.fn();

    const sermonWithoutPlan = {
      ...sermon,
      plan: undefined,
      outline: {
        introduction: [{ id: "p1", text: "Intro 1" }],
        main: [],
        conclusion: [],
      },
    };

    const { result } = renderHook(() =>
      usePlanActions({
        sermon: sermonWithoutPlan,
        planVolume: ALL_SHORT,
        outlineLookup,
        generatedContent: {},
        t,
        setGeneratingIds: createGeneratingIdsHarness().setGeneratingIds,
        onGenerated: jest.fn(),
        onSaved,
      })
    );

    await act(async () => {
      await result.current.saveSermonPoint("p1", { p1: "Fresh intro" }, "introduction");
    });

    /**
     * ONLY the edited node travels. The old shape rebuilt the whole section — its markdown
     * and every other point's text — from this screen's copy, which is how saving the
     * introduction could blank what another device had written into it.
     */
    expect(mockSavePlanText).toHaveBeenCalledWith(
      "sermon-1",
      { p1: "Fresh intro" },
      [],
      expect.objectContaining({ userId: "user-1" })
    );
    expect(onSaved).toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith("plan.pointSaved");
  });
});
