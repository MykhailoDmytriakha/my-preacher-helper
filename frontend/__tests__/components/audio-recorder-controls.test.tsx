import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import {
  AudioLevelIndicator,
  AudioRecoveryPanel,
  ErrorBanner,
  RecordingBar,
  SplitRecordButton,
} from "@/components/audio-recorder/AudioRecorderControls";

const t = (key: string) => key;

describe("AudioRecorderControls", () => {
  const bar = (over: Partial<Parameters<typeof RecordingBar>[0]> = {}) => {
    const actions = { onStop: jest.fn(), onPause: jest.fn(), onResume: jest.fn(), onCancel: jest.fn() };
    const props = { isInitializing: false, isPaused: false, appliedVariant: "standard" as const, recordingTime: 44, maxDuration: 300,
      progressPercentage: 15, formatTime: (seconds: number) => `${seconds}s`, t, ...actions, ...over };
    return { actions, view: render(<RecordingBar {...props} />), props };
  };

  it.each(["standard", "mini"] as const)("stops, pauses, goes on and cancels from one bar (%s)", appliedVariant => {
    const { actions, view, props } = bar({ appliedVariant });
    expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label")))
      .toEqual(["audio.stopRecording", "audio.pauseRecording", "audio.cancelRecording"]);
    expect(screen.getByText("44s / 300s")).toBeInTheDocument();
    expect(screen.getByTestId("recording-fill")).toHaveStyle({ width: "15%" });
    fireEvent.click(screen.getByRole("button", { name: "audio.pauseRecording" }));
    view.rerender(<RecordingBar {...props} isPaused />);
    fireEvent.click(screen.getByRole("button", { name: "audio.resumeRecording" }));
    fireEvent.click(screen.getByRole("button", { name: "audio.cancelRecording" }));
    fireEvent.click(screen.getByRole("button", { name: "audio.stopRecording" }));
    for (const action of Object.values(actions)) expect(action).toHaveBeenCalledTimes(1);
  });

  it("counts the last seconds down in place of the time", () => {
    bar({ isInGracePeriod: true, gracePeriodRemaining: 3 });
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByText(/300s/)).toBeNull();
  });

  it("can only be cancelled while the microphone is being asked for", () => {
    bar({ isInitializing: true });
    expect(screen.getByRole("status")).toHaveTextContent("audio.initializing");
    expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual(["audio.cancelRecording"]);
  });

  it("renders the saved-audio recovery panel and wires recovery actions", () => {
    const onRetry = jest.fn();
    const onRecordAgain = jest.fn();
    const onDiscard = jest.fn();
    const { rerender, container } = render(
      <AudioRecoveryPanel
        show={false}
        audioUrl="blob:recording"
        errorMessage="transcription failed"
        appliedVariant="mini"
        isProcessing={false}
        onRetry={onRetry}
        onRecordAgain={onRecordAgain}
        onDiscard={onDiscard}
        t={t}
      />
    );

    expect(container).toBeEmptyDOMElement();

    rerender(
      <AudioRecoveryPanel
        show={true}
        audioUrl="blob:recording"
        errorMessage="transcription failed"
        appliedVariant="standard"
        isProcessing={false}
        onRetry={onRetry}
        onRecordAgain={onRecordAgain}
        onDiscard={onDiscard}
        t={t}
      />
    );

    expect(screen.getByText("audio.savedRecording")).toBeInTheDocument();
    expect(screen.getByText("transcription failed")).toBeInTheDocument();
    expect(screen.getByLabelText("audio.playRecording")).toHaveAttribute("src", "blob:recording");

    fireEvent.click(screen.getByRole("button", { name: "audio.retryTranscription" }));
    fireEvent.click(screen.getByRole("button", { name: "audio.recordAgain" }));
    fireEvent.click(screen.getByRole("button", { name: "audio.discardRecording" }));

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRecordAgain).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    // No count of attempts: it read as if the last one would lose the recording.
    expect(screen.getByRole("button", { name: "audio.retryTranscription" })).toHaveTextContent(/^audio\.retryTranscription$/);
  });

  it("disables recovery retry actions only while processing", () => {
    const onRetry = jest.fn();
    const { rerender } = render(
      <AudioRecoveryPanel
        show={true}
        audioUrl="blob:recording"
        errorMessage="boom"
        appliedVariant="mini"
        isProcessing={false}
        onRetry={onRetry}
        onRecordAgain={jest.fn()}
        onDiscard={jest.fn()}
        t={t}
      />
    );

    expect(screen.getByRole("button", { name: "audio.retryTranscription" })).toBeEnabled();

    rerender(
      <AudioRecoveryPanel
        show={true}
        audioUrl="blob:recording"
        errorMessage="boom"
        appliedVariant="mini"
        isProcessing={true}
        onRetry={onRetry}
        onRecordAgain={jest.fn()}
        onDiscard={jest.fn()}
        t={t}
      />
    );

    expect(screen.getByRole("button", { name: "audio.retryTranscription" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "audio.recordAgain" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "audio.discardRecording" })).toBeDisabled();
  });

  /**
   * PAST THE LIMIT THE PANEL MUST NOT ASK FOR A POINTLESS CLICK.
   *
   * Retrying the same step cannot succeed while the month's allowance is spent, and the panel
   * offered it anyway — "retry transcription (1/3)", in the middle of a message saying the
   * limit is reached. The ways OUT still have to be there: the recording is on the device and
   * downloading it is the thing that actually helps.
   */
  it("drops the retry action once the monthly limit is the reason", () => {
    const onDownload = jest.fn();
    render(
      <AudioRecoveryPanel
        show={true}
        audioUrl="blob:recording"
        errorMessage="audio.limitReached"
        appliedVariant="standard"
        isProcessing={false}
        limitReached={true}
        onRetry={jest.fn()}
        onRecordAgain={jest.fn()}
        onDiscard={jest.fn()}
        onDownload={onDownload}
        t={t}
      />
    );

    expect(screen.queryByRole("button", { name: "audio.retryTranscription" })).not.toBeInTheDocument();
    expect(screen.getByText("audio.savedRecording")).toBeInTheDocument();
    expect(screen.getByText("audio.limitReached")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "audio.downloadRecording" }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it("keeps the recovery panel calm — nothing was lost, so nothing is dressed as an alarm", () => {
    render(
      <AudioRecoveryPanel
        show={true}
        audioUrl="blob:recording"
        errorMessage="transcription failed"
        appliedVariant="standard"
        isProcessing={false}
        onRetry={jest.fn()}
        onRecordAgain={jest.fn()}
        onDiscard={jest.fn()}
        t={t}
      />
    );

    // The amber field and the hazard triangle said "something went wrong with your thought"
    // about the moment the thought was successfully put beyond reach of loss.
    const panel = screen.getByTestId("audio-recovery-panel");
    expect(panel.className).not.toMatch(/amber|red|rose/);
    // Exactly one filled action: there is one thing to do and three ways out.
    expect(screen.getByRole("button", { name: "audio.retryTranscription" })).toHaveClass("bg-blue-600");
    ["audio.recordAgain", "audio.downloadRecording", "audio.discardRecording"].forEach((name) => {
      const button = screen.queryByRole("button", { name });
      if (button) expect(button.className).not.toMatch(/bg-(green|indigo|amber)/);
    });
  });

  it("covers error banner variants and dismiss action", () => {
    const onClose = jest.fn();
    const { rerender, container } = render(
      <ErrorBanner errorMessage={null} appliedVariant="standard" onClose={onClose} t={t} />
    );

    expect(container).toBeEmptyDOMElement();

    rerender(<ErrorBanner errorMessage="boom" appliedVariant="mini" onClose={onClose} t={t} />);
    fireEvent.click(screen.getByRole("button", { name: "audio.closeError" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<ErrorBanner errorMessage="boom" appliedVariant="standard" onClose={onClose} t={t} />);
    expect(screen.getByText("boom")).toBeInTheDocument();
  });

  it("covers audio level visibility rules and rendering", () => {
    const { rerender, container } = render(
      <AudioLevelIndicator isRecording={false} isPaused={false} audioLevel={40} t={t} />
    );

    expect(container).toBeEmptyDOMElement();

    rerender(<AudioLevelIndicator isRecording={true} isPaused={true} audioLevel={40} t={t} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<AudioLevelIndicator isRecording={true} isPaused={false} audioLevel={0} t={t} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<AudioLevelIndicator isRecording={true} isPaused={false} audioLevel={41.6} t={t} />);
    expect(screen.getByText("audio.audioLevel:")).toBeInTheDocument();
    expect(screen.getByText("42%")).toBeInTheDocument();
  });

  it("covers split record button click and disabled state", () => {
    const onStart = jest.fn();
    const { rerender } = render(
      <SplitRecordButton
        splitLeft={<div>left</div>}
        isButtonDisabled={false}
        onStart={onStart}
        t={t}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "audio.newRecording" }));
    expect(onStart).toHaveBeenCalledTimes(1);

    rerender(
      <SplitRecordButton
        splitLeft={<div>left</div>}
        isButtonDisabled={true}
        onStart={onStart}
        t={t}
      />
    );

    expect(screen.getByRole("button", { name: "audio.newRecording" })).toBeDisabled();
  });
});
