import { act, fireEvent, render, screen, within } from "@testing-library/react";

import ScratchPanel from "../ScratchPanel";
const mockRecordingRows = new Map<string, unknown>();
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (id: string) => mockRecordingRows.get(id)),
  entries: jest.fn(async () => Array.from(mockRecordingRows.entries())),
  update: jest.fn(async (id: string, change: (old: unknown) => unknown) => { mockRecordingRows.set(id, change(mockRecordingRows.get(id))); }),
}));
beforeEach(() => {
  mockRecordingRows.clear();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
});


import type { ScratchNote } from "@/models/models";
import type { ComponentProps } from "react";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => {
      const translations: Record<string, string> = {
        "common.close": "Close",
        "scratch.title": "Scratch Notes",
        "scratch.subtitle": "Capture unfinished thoughts before they become sermon structure.",
        "scratch.badge": "Scratch",
        "scratch.capture.manualAdd": "Write a note",
        "scratch.capture.manualLabel": "Write a note",
        "scratch.capture.add": "Add",
        "scratch.capture.manualSuccess": "Note added to scratch notes.",
        "scratch.capture.manualError": "Could not add the note.",
        "scratch.capture.empty": "No scratch notes yet.",
        "scratch.capture.toBoard": "Work on the plan",
        "scratch.capture.back": "Scratch notes",
        "scratch.voice.success": "Voice note added to scratch notes.",
        "scratch.voice.error": "Could not transcribe this scratch note.",
        "scratch.card.edit": "Edit note",
        "scratch.card.delete": "Delete note",
        "scratch.card.deleteSuccess": "Note deleted",
        "scratch.card.undoDelete": "Undo",
        "scratch.card.deleteConfirmTitle": "Delete note?",
        "scratch.card.deleteConfirm": `This scratch note will be deleted: ${params?.text ?? ""}`,
        "common.delete": "Delete",
        "common.cancel": "Cancel",
        "scratch.card.save": "Save",
        "scratch.card.cancel": "Cancel",
        "scratch.card.placedIn": `In ${params?.section ?? ""}`,
        "scratch.sections.main": "Main part",
        "scratch.board.unplace": "to pool",
      };
      return translations[key] ?? key;
    },
  }),
}));

jest.mock("@/providers/ConnectionProvider", () => ({
  useConnection: () => ({ isMagicAvailable: true }),
}));

jest.mock("@/services/thought.service", () => ({
  transcribeThoughtAudio: jest.fn(),
}));

jest.mock("@/components/sermon/AudioRecorderPortalBridge", () => {
  const React = jest.requireActual("react") as typeof import("react");

  return {
    __esModule: true,
    default: ({ manualControl }: { manualControl: React.ReactNode }) =>
      React.createElement(
        "div",
        null,
        React.createElement("button", { type: "button" }, "New recording"),
        manualControl
      ),
  };
});

jest.mock("@/components/ui/ConfirmModal", () => {
  const React = jest.requireActual("react") as typeof import("react");

  return {
    __esModule: true,
    default: ({
      isOpen,
      onClose,
      onConfirm,
      title,
      description,
      confirmText,
      cancelText,
    }: {
      isOpen: boolean;
      onClose: () => void;
      onConfirm: () => void;
      title: string;
      description?: string;
      confirmText?: string;
      cancelText?: string;
    }) =>
      isOpen
        ? React.createElement(
            "div",
            { role: "dialog", "aria-label": title },
            React.createElement("p", null, description),
            React.createElement(
              "button",
              { type: "button", onClick: onConfirm },
              confirmText ?? "Confirm"
            ),
            React.createElement(
              "button",
              { type: "button", onClick: onClose },
              cancelText ?? "Cancel"
            )
          )
        : null,
  };
});

jest.mock("sonner", () => ({
  toast: {
    success: jest.fn(() => "scratch-undo"),
    error: jest.fn(),
    loading: jest.fn(),
    dismiss: jest.fn(),
  },
}));

const toastMock = () =>
  (jest.requireMock("sonner") as {
    toast: {
      success: jest.Mock;
      error: jest.Mock;
      loading: jest.Mock;
      dismiss: jest.Mock;
    };
  }).toast;

function renderScratchPanel(overrides: Partial<ComponentProps<typeof ScratchPanel>> = {}) {
  const props: ComponentProps<typeof ScratchPanel> = {
    sermonId: "sermon-1",
    notes: [],
    addScratchNote: jest.fn(async (note: ScratchNote) => note),
    isScratchNoteCaptured: jest.fn(() => false),
    addRecordedScratchNote: jest.fn(async (text: string, id: string) => ({ id, text, createdAt: "2026-07-05T00:00:00.000Z" })),
    restoreScratchNote: jest.fn(async (note: ScratchNote) => note),
    updateScratchNote: jest.fn(),
    deleteScratchNote: jest.fn(),
    isScratchWritePending: false,
    placeScratchNotes: jest.fn(() => Promise.resolve()),
    createPointWithScratch: jest.fn(() => Promise.resolve(true)),
    addOutlinePoint: jest.fn(),
    addOutlineSubPoint: jest.fn(),
    removeOutlinePoint: jest.fn(),
    renameOutlineTitle: jest.fn(),
    removeOutlineSubPoint: jest.fn(),
    pointThoughtCount: jest.fn(() => 0),
    ...overrides,
  };

  const view = render(<ScratchPanel {...props} />);
  return { ...props, updatePanel: (next: Partial<ComponentProps<typeof ScratchPanel>>) =>
    view.rerender(<ScratchPanel {...props} {...next} />) };
}

describe("ScratchPanel", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("shows a labeled manual note button and a clear add form", async () => {
    const props = renderScratchPanel();

    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));

    const input = screen.getByRole("textbox", { name: "Write a note" });
    expect(input).toHaveAttribute("placeholder", "Write a note");
    expect(screen.getByRole("button", { name: "Add" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Close" })).toBeVisible();

    fireEvent.change(input, { target: { value: "  Manual note  " } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });

    expect(props.addScratchNote).toHaveBeenCalledWith(expect.objectContaining({ text: "Manual note" }));
    expect(toastMock().success).not.toHaveBeenCalledWith(
      "Note added to scratch notes.",
      expect.anything()
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("textbox", { name: "Write a note" })).not.toBeInTheDocument();
  });

  it("keeps the words until local capture and retries the same note after a failure", async () => {
    let reject!: (error: Error) => void;
    const attempt = new Promise<ScratchNote>((_resolve, fail) => { reject = fail; });
    const addScratchNote = jest.fn(async (note: ScratchNote) => note).mockReturnValueOnce(attempt);
    const { updatePanel } = renderScratchPanel({ addScratchNote });
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    const input = screen.getByRole("textbox", { name: "Write a note" });
    const add = screen.getByRole("button", { name: "Add" });

    fireEvent.change(input, { target: { value: "Keep these words" } });
    fireEvent.click(add);
    expect(input).toHaveValue("Keep these words");
    expect(add).toBeDisabled();
    const candidate = addScratchNote.mock.calls[0][0];
    updatePanel({ notes: [candidate] });
    expect(screen.queryByTestId(`scratch-sketch-${candidate.id}`)).not.toBeInTheDocument();
    fireEvent.submit(input.closest("form")!);
    expect(addScratchNote).toHaveBeenCalledTimes(1);

    await act(async () => { reject(new Error("Local capture failed")); });
    expect(input).toHaveValue("Keep these words");
    expect(add).toBeEnabled();
    await act(async () => { fireEvent.click(add); });
    expect(addScratchNote).toHaveBeenNthCalledWith(2, candidate, ["Keep these words"]);
    expect(input).toHaveValue("");
    expect(screen.getByTestId(`scratch-sketch-${candidate.id}`)).toBeVisible();
  });

  it("keeps newer input when an earlier note finishes saving", async () => {
    let accept!: () => void;
    const receipt = new Promise<void>(resolve => { accept = resolve; });
    const addScratchNote = jest.fn(async (note: ScratchNote) => { await receipt; return note; });
    renderScratchPanel({ addScratchNote });
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    const input = screen.getByRole("textbox", { name: "Write a note" });
    fireEvent.change(input, { target: { value: "Earlier note" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(input, { target: { value: "Next note" } });

    await act(async () => { accept(); });
    expect(input).toHaveValue("Next note");
    expect(screen.getByRole("button", { name: "Add" })).toBeEnabled();
  });

  it("shows an exact capture finished by the shared editor without clearing later typing", async () => {
    const addScratchNote = jest.fn(async (note: ScratchNote) => note).mockRejectedValueOnce(new Error("Local capture failed"));
    const { updatePanel } = renderScratchPanel({ addScratchNote });
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    const input = screen.getByRole("textbox", { name: "Write a note" });
    fireEvent.change(input, { target: { value: "Earlier note" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });
    const captured = addScratchNote.mock.calls[0][0];
    updatePanel({ notes: [captured] });
    expect(screen.queryByTestId(`scratch-sketch-${captured.id}`)).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Next note" } });
    updatePanel({ notes: [captured], isScratchNoteCaptured: candidate => candidate.id === captured.id });
    expect(screen.getByTestId(`scratch-sketch-${captured.id}`)).toBeVisible();
    expect(input).toHaveValue("Next note");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });
    expect(addScratchNote.mock.calls[1][0].id).not.toBe(captured.id);
  });

  it("edits a durably queued scratch note while a write is still pending", () => {
    const note = { id: "note-1", text: "Already saved on this device", createdAt: "2026-07-05" };
    const props = renderScratchPanel({ notes: [note], isScratchWritePending: true, canEditQueuedNotes: true });
    const card = within(screen.getByTestId("scratch-sketch-note-1"));

    fireEvent.click(card.getByRole("button", { name: "Edit note" }));
    const editor = card.getByRole("textbox");
    fireEvent.change(editor, { target: { value: "Continued while offline" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(props.updateScratchNote).toHaveBeenCalledWith("note-1", { text: "Continued while offline" });
    fireEvent.click(card.getByRole("button", { name: "Delete note" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(props.deleteScratchNote).not.toHaveBeenCalled();
  });

  it("hands off words already typed if delivery needs a decision before Enter", () => {
    const note = { id: "note-1", text: "Already saved on this device", createdAt: "2026-07-05" };
    const props = renderScratchPanel({ notes: [note], isScratchWritePending: true, canEditQueuedNotes: true });
    const card = within(screen.getByTestId("scratch-sketch-note-1"));
    fireEvent.click(card.getByRole("button", { name: "Edit note" }));
    const editor = card.getByRole("textbox");
    fireEvent.change(editor, { target: { value: "Words typed before the refusal" } });

    props.updatePanel({ canEditQueuedNotes: false });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(props.updateScratchNote).toHaveBeenCalledWith("note-1", { text: "Words typed before the refusal" });
    fireEvent.click(card.getByRole("button", { name: "Edit note" }));
    expect(card.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("allows changing only the independent draft during review and never reports a refused deletion as success", async () => {
    const note = { id: "new", text: "Independent words", createdAt: "2026-07-05" };
    const before = { ...note, id: "old", text: "Earlier words" };
    const change = jest.fn();
    const remove = jest.fn().mockRejectedValue(new Error("The draft changed"));
    renderScratchPanel({ notes: [note, before], isScratchWritePending: true, isScratchDraft: id => id === note.id,
      captureScratchText: () => change, deleteScratchNote: remove });
    const card = within(screen.getByTestId("scratch-sketch-new"));
    const prior = within(screen.getByTestId("scratch-sketch-old"));
    expect(prior.getByRole("button", { name: "Edit note" })).toBeDisabled();
    expect(prior.getByRole("button", { name: "Delete note" })).toBeDisabled();
    fireEvent.click(card.getByRole("button", { name: "Edit note" }));
    fireEvent.change(card.getByRole("textbox"), { target: { value: "More words" } });
    fireEvent.keyDown(card.getByRole("textbox"), { key: "Enter" });
    expect(change).toHaveBeenCalledWith("More words");
    fireEvent.click(card.getByRole("button", { name: "Delete note" }));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" })); });
    expect(remove).toHaveBeenCalledWith("new");
    expect(toastMock().error).toHaveBeenCalled();
    expect(toastMock().success).not.toHaveBeenCalled();
    expect(card.getByText("Independent words")).toBeVisible();
  });

  it("keeps an unproven pending note read-only", () => {
    const note = { id: "note-1", text: "Pending local storage", createdAt: "2026-07-05" };
    const props = renderScratchPanel({ notes: [note], isScratchWritePending: true });
    const card = within(screen.getByTestId("scratch-sketch-note-1"));
    // The pencil and the bin stay on the card, switched off until the write is kept on the device.
    expect(card.getByRole("button", { name: "Edit note" })).toBeDisabled();
    expect(card.getByRole("button", { name: "Delete note" })).toBeDisabled();
    fireEvent.click(card.getByRole("button", { name: "Edit note" }));
    expect(card.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Delete note" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(props.deleteScratchNote).not.toHaveBeenCalled();
    expect(props.updateScratchNote).not.toHaveBeenCalled();
  });

  it("keeps scratch labels out of note cards and restores a deleted note from the toast action", async () => {
    const note: ScratchNote = {
      id: "note-1",
      text: "A concrete preaching note",
      createdAt: "2026-07-05T00:00:00.000Z",
    };
    const props = renderScratchPanel({ notes: [note] });

    const card = screen.getByTestId("scratch-sketch-note-1");
    expect(within(card).queryByText("Scratch")).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Delete note" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));

    expect(props.deleteScratchNote).toHaveBeenCalledWith("note-1");
    const [, options] = toastMock().success.mock.calls[0] as [
      string,
      { position: string; action: { label: string; onClick: (event: MouseEvent) => Promise<void> } },
    ];
    expect(toastMock().success).toHaveBeenCalledWith(
      "Note deleted",
      expect.objectContaining({
        position: "bottom-right",
        action: expect.objectContaining({ label: "Undo" }),
      })
    );

    await act(async () => { await options.action.onClick(new MouseEvent("click", { cancelable: true })); });
    expect(props.restoreScratchNote).toHaveBeenCalledWith(note);
  });

  it("starts restoration only once while the offered Undo is still being captured", async () => {
    const note: ScratchNote = { id: "note-1", text: "Keep these words", createdAt: "2026-07-05" };
    let settle!: (value: ScratchNote | null) => void;
    const capture = new Promise<ScratchNote | null>(resolve => { settle = resolve; });
    const restore = jest.fn(() => capture);
    renderScratchPanel({ notes: [note], restoreScratchNote: restore });
    fireEvent.click(within(screen.getByTestId("scratch-sketch-note-1")).getByRole("button", { name: "Delete note" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    const options = toastMock().success.mock.calls[0][1] as { action: { onClick: (event: MouseEvent) => Promise<void> } };
    let first!: Promise<void>; let second!: Promise<void>;
    act(() => {
      first = options.action.onClick(new MouseEvent("click", { cancelable: true }));
      second = options.action.onClick(new MouseEvent("click", { cancelable: true }));
    });
    const calls = restore.mock.calls.length;
    await act(async () => { settle(note); await Promise.all([first, second]); });
    expect(calls).toBe(1);
  });

  it("keeps the Undo visible as saving and guards reload until the local capture finishes", async () => {
    const note: ScratchNote = { id: "note-1", text: "Keep these words", createdAt: "2026-07-05" };
    let settle!: (value: ScratchNote) => void;
    const capture = new Promise<ScratchNote>(resolve => { settle = resolve; });
    renderScratchPanel({ notes: [note], restoreScratchNote: () => capture });
    fireEvent.click(within(screen.getByTestId("scratch-sketch-note-1")).getByRole("button", { name: "Delete note" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));

    const [, options] = toastMock().success.mock.calls[0] as [
      string,
      { action: { onClick: (event: MouseEvent) => Promise<void> } },
    ];
    const click = new MouseEvent("click", { cancelable: true });
    const reloadWhileSaving = new Event("beforeunload", { cancelable: true });
    let undo!: Promise<void>;
    act(() => { undo = options.action.onClick(click); });
    try {
      window.dispatchEvent(reloadWhileSaving);
      expect(click.defaultPrevented).toBe(true);
      expect(reloadWhileSaving.defaultPrevented).toBe(true);
      expect(toastMock().loading).toHaveBeenCalledWith(
        "dataSync.phase.savingLocally",
        { id: "scratch-undo", position: "bottom-right", action: undefined, dismissible: false }
      );
      expect(toastMock().dismiss).not.toHaveBeenCalled();
    } finally {
      await act(async () => { settle(note); await undo; });
    }
    const reloadAfterSaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(reloadAfterSaving);
    expect(reloadAfterSaving.defaultPrevented).toBe(false);
    expect(toastMock().dismiss).toHaveBeenCalledWith("scratch-undo");
  });

  it("reports a failed Undo and keeps it available to retry", async () => {
    const note: ScratchNote = { id: "note-1", text: "Keep these words", createdAt: "2026-07-05" };
    const failure = new Error("Local capture failed");
    const report = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const props = renderScratchPanel({ notes: [note], restoreScratchNote: jest.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(note) });
      fireEvent.click(within(screen.getByTestId("scratch-sketch-note-1")).getByRole("button", { name: "Delete note" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
      const options = toastMock().success.mock.calls[0][1] as { action: { onClick: (event: MouseEvent) => Promise<void> } };
      await act(async () => { await options.action.onClick(new MouseEvent("click", { cancelable: true })); });
      expect(props.restoreScratchNote).toHaveBeenCalledWith(note);
      expect(toastMock().error).toHaveBeenCalledWith("common.saveError", {
        id: "scratch-undo", position: "bottom-right", dismissible: true, action: options.action,
      });
      expect(toastMock().dismiss).not.toHaveBeenCalled();
      const reloadAfterFailure = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(reloadAfterFailure);
      expect(reloadAfterFailure.defaultPrevented).toBe(false);
      await act(async () => { await options.action.onClick(new MouseEvent("click", { cancelable: true })); });
      expect(props.restoreScratchNote).toHaveBeenCalledTimes(2);
      expect(toastMock().dismiss).toHaveBeenCalledWith("scratch-undo");
      expect(report).toHaveBeenCalledWith("Failed to restore a scratch note", failure);
    } finally { report.mockRestore(); }
  });

  it("asks for confirmation before deleting a note and keeps it when the preacher backs out", () => {
    const note: ScratchNote = {
      id: "note-1",
      text: "An idea that would be painful to retype",
      createdAt: "2026-07-05T00:00:00.000Z",
    };
    const props = renderScratchPanel({ notes: [note] });

    fireEvent.click(
      within(screen.getByTestId("scratch-sketch-note-1")).getByRole("button", {
        name: "Delete note",
      })
    );

    // Armed, not fired: nothing is gone yet and the note text is quoted back.
    expect(props.deleteScratchNote).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "This scratch note will be deleted: An idea that would be painful to retype"
      )
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(props.deleteScratchNote).not.toHaveBeenCalled();
    expect(toastMock().success).not.toHaveBeenCalled();
    expect(screen.getByTestId("scratch-sketch-note-1")).toBeInTheDocument();
  });

  it("routes an emptied note through the same confirmation instead of deleting silently", () => {
    const note: ScratchNote = {
      id: "note-1",
      text: "A note about to be cleared",
      createdAt: "2026-07-05T00:00:00.000Z",
    };
    const props = renderScratchPanel({ notes: [note] });

    fireEvent.click(within(screen.getByTestId("scratch-sketch-note-1")).getByRole("button", { name: "Edit note" }));
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "   " } });
    fireEvent.blur(textarea);

    expect(props.deleteScratchNote).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(props.deleteScratchNote).toHaveBeenCalledWith("note-1");
  });
});
