import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { act } from 'react-dom/test-utils';

import '@testing-library/jest-dom';
import { FocusRecorderButton } from '@/components/FocusRecorderButton';
import { getAudioGracePeriod } from '@/utils/audioRecorderConfig';

// Mock the translation hook
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

// Mock MediaDevices and MediaRecorder
const mockGetUserMedia = jest.fn();
const mockStop = jest.fn();
const mockMediaRecorderStart = jest.fn();
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

// Mock MediaRecorder
class MockMediaRecorder {
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string = 'audio/webm';

  constructor(_stream: MediaStream, options?: { mimeType: string }) {
    this.mimeType = options?.mimeType || 'audio/webm';
  }

  start(...args: unknown[]) {
    mockMediaRecorderStart(...args);
    this.state = 'recording';
  }

  pause() {
    this.state = 'paused';
  }

  resume() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    if (this.onstop) {
      setTimeout(() => {
        if (this.ondataavailable) {
          this.ondataavailable({ data: new Blob(['test'], { type: 'audio/webm' }) });
        }
        if (this.onstop) {
          this.onstop();
        }
      }, 0);
    }
  }

  static isTypeSupported(mimeType: string) {
    return mimeType === 'audio/webm;codecs=opus';
  }
}

// Mock AudioContext
class MockAudioContext {
  state: string = 'running';

  createMediaStreamSource() {
    return {
      connect: jest.fn(),
    };
  }

  createAnalyser() {
    return {
      fftSize: 256,
      frequencyBinCount: 128,
      getByteFrequencyData: jest.fn(),
    };
  }

  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

describe('FocusRecorderButton', () => {
  beforeEach(() => {
    // Reset mocks
    mockGetUserMedia.mockClear();
    mockStop.mockClear();
    mockMediaRecorderStart.mockClear();

    // Setup MediaDevices mock
    Object.defineProperty(global.navigator, 'mediaDevices', {
      value: {
        getUserMedia: mockGetUserMedia,
      },
      writable: true,
    });

    mockGetUserMedia.mockResolvedValue({
      getTracks: () => [{ stop: mockStop }],
    } as unknown as MediaStream);

    // Setup MediaRecorder mock
    global.MediaRecorder = MockMediaRecorder as any;

    // Setup AudioContext mock
    global.AudioContext = MockAudioContext as any;

    // Mock requestAnimationFrame
    global.requestAnimationFrame = jest.fn((cb) => {
      cb(0);
      return 0;
    });

    // Mock cancelAnimationFrame
    global.cancelAnimationFrame = jest.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: jest.fn(() => 'blob:focus-recording'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: jest.fn(),
    });
    delete process.env.NEXT_PUBLIC_AUDIO_GRACE_PERIOD;
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    if (originalCreateObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: originalCreateObjectURL,
      });
    } else {
      delete (URL as any).createObjectURL;
    }
    if (originalRevokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: originalRevokeObjectURL,
      });
    } else {
      delete (URL as any).revokeObjectURL;
    }
  });

  describe('Rendering', () => {
    it('should render idle state with gray button', () => {
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} />);

      const button = screen.getByRole('button');
      expect(button).toBeInTheDocument();
      expect(button).toHaveClass('bg-gray-500');
      expect(button).toHaveAttribute('aria-label', 'audio.newRecording');
    });

    it('should render small size variant', () => {
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} size="small" />);

      const button = screen.getByRole('button');
      expect(button).toHaveClass('w-10');
      expect(button).toHaveClass('h-10');
    });

    it('stands inside a text field at the size of a finger', () => {
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} size="field" />);

      expect(screen.getByRole('button')).toHaveClass('w-12', 'h-12');
    });

    it('should show microphone icon in idle state', () => {
      const { container } = render(<FocusRecorderButton onRecordingComplete={jest.fn()} />);

      // Check for MicrophoneIcon (it has a specific class or SVG structure)
      const svgIcon = container.querySelector('svg');
      expect(svgIcon).toBeInTheDocument();
    });

    it('should be disabled when disabled prop is true', () => {
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} disabled={true} />);

      const button = screen.getByRole('button');
      expect(button).toBeDisabled();
      expect(button).toHaveClass('disabled:opacity-50');
    });

    it('should be disabled when isProcessing is true', () => {
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} isProcessing={true} />);

      const button = screen.getByRole('button');
      expect(button).toBeDisabled();
    });
  });

  describe('Recording Functionality', () => {
    it('keeps an already focused text field during the primary recorder press when requested', async () => {
      const preserveFocusOnPress = jest.fn(() => true);
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} preserveFocusOnPress={preserveFocusOnPress} />);

      const start = screen.getByRole('button', { name: 'audio.newRecording' });
      expect(fireEvent.mouseDown(start, { button: 0 })).toBe(false);
      expect(fireEvent.mouseDown(start, { button: 2 })).toBe(true);
      fireEvent.click(start);

      await waitFor(() => expect(screen.getByRole('button', { name: 'audio.stopRecording' })).toBeEnabled());
      const stop = screen.getByRole('button', { name: 'audio.stopRecording' });
      expect(fireEvent.mouseDown(stop, { button: 0 })).toBe(false);
      const pause = screen.getByRole('button', { name: 'audio.pauseRecording' });
      expect(fireEvent.mouseDown(pause, { button: 0 })).toBe(false);
      fireEvent.click(pause);
      const resume = screen.getByRole('button', { name: 'audio.resumeRecording' });
      expect(fireEvent.mouseDown(resume, { button: 0 })).toBe(false);
      expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'audio.cancelRecording' }), { button: 0 })).toBe(false);
      preserveFocusOnPress.mockReturnValue(false);
      expect(fireEvent.mouseDown(stop, { button: 0 })).toBe(true);
    });

    it('should show initializing state while waiting for microphone permission', async () => {
      let resolveStream: ((stream: MediaStream) => void) | undefined;
      const pendingStream = new Promise<MediaStream>((resolve) => {
        resolveStream = resolve;
      });

      mockGetUserMedia.mockReturnValueOnce(pendingStream);

      const onRecordingComplete = jest.fn();
      const { container, unmount } = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const button = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toBeDisabled();
        expect(button).toHaveClass('bg-amber-700');
      });

      const initializingIcon = container.querySelector('svg.animate-pulse');
      expect(initializingIcon).toBeInTheDocument();

      // Resolve to avoid leaving a pending promise in the test
      act(() => {
        resolveStream?.({
          getTracks: () => [{ stop: mockStop }],
        } as unknown as MediaStream);
      });

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      unmount();
    });

    it('should start recording on button click', async () => {
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(mockGetUserMedia).toHaveBeenCalledWith({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      });

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
        expect(button).toHaveAttribute('aria-label', 'audio.stopRecording');
      });
    });

    it('starts MediaRecorder without a timeslice to keep one valid audio container', async () => {
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} />);

      fireEvent.click(screen.getByRole('button'));

      await waitFor(() => {
        expect(mockMediaRecorderStart).toHaveBeenCalledWith();
      });
    });

    it('should show countdown timer when recording', async () => {
      jest.useFakeTimers();
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} maxDuration={90} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      // Timer should show remaining time (90 seconds initially)
      expect(screen.getByText('1:30')).toBeInTheDocument();

      // Advance timer by 1 second
      jest.advanceTimersByTime(1000);

      await waitFor(() => {
        expect(screen.getByText('1:29')).toBeInTheDocument();
      });

      jest.useRealTimers();
    });

    it('should show cancel button when recording', async () => {
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const recordButton = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(recordButton);

      await waitFor(() => {
        const cancelButton = screen.getByRole('button', { name: 'audio.cancelRecording' });
        expect(cancelButton).toBeInTheDocument();
      });
    });

    it('pauses the countdown when paused and resumes after resume', async () => {
      jest.useFakeTimers();
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} maxDuration={10} />);

      const recordButton = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(recordButton);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'audio.pauseRecording' })).toBeInTheDocument();
      });

      await act(async () => {
        jest.advanceTimersByTime(2000);
      });

      expect(screen.getByText('0:08')).toBeInTheDocument();

      const pauseButton = screen.getByRole('button', { name: 'audio.pauseRecording' });
      fireEvent.click(pauseButton);

      await act(async () => {
        jest.advanceTimersByTime(3000);
      });

      expect(screen.getByText('0:08')).toBeInTheDocument();

      const resumeButton = screen.getByRole('button', { name: 'audio.resumeRecording' });
      fireEvent.click(resumeButton);

      await act(async () => {
        jest.advanceTimersByTime(2000);
      });

      expect(screen.getByText('0:06')).toBeInTheDocument();

      jest.useRealTimers();
    });

    it('should cancel recording when cancel button is clicked', async () => {
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const recordButton = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(recordButton);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'audio.cancelRecording' })).toBeInTheDocument();
      });

      const cancelButton = screen.getByRole('button', { name: 'audio.cancelRecording' });
      fireEvent.click(cancelButton);

      await waitFor(() => {
        expect(onRecordingComplete).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'audio.cancelRecording' })).not.toBeInTheDocument();
      });
    });

    it('should stop recording and call onRecordingComplete', async () => {
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const button = screen.getByRole('button');

      // Start recording
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      // Stop recording
      fireEvent.click(button);

      await waitFor(() => {
        expect(onRecordingComplete).toHaveBeenCalledWith(expect.any(Blob));
      });
    });

    it('keeps a failed outline recording playable and retries the saved blob', async () => {
      const onRecordingComplete = jest.fn();
      const onClearError = jest.fn();
      const { rerender } = render(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          onClearError={onClearError}
        />
      );

      const button = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      fireEvent.click(button);

      await waitFor(() => {
        expect(onRecordingComplete).toHaveBeenCalledTimes(1);
      });

      rerender(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          transcriptionError={{ said: "transcription failed" }}
          onClearError={onClearError}
        />
      );

      expect(await screen.findByText('audio.savedRecording')).toBeInTheDocument();
      expect(screen.getByLabelText('audio.playRecording')).toHaveAttribute('src', 'blob:focus-recording');

      onClearError.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'audio.retryTranscription' }));

      expect(onClearError).not.toHaveBeenCalled();
      expect(onRecordingComplete).toHaveBeenCalledTimes(2);
      expect(onRecordingComplete).toHaveBeenLastCalledWith(expect.any(Blob));
    });

    it('delegates Retry to onRetry WITHOUT calling the destructive onClearError (Popper Critical 2)', async () => {
      const onRecordingComplete = jest.fn();
      const onRetry = jest.fn();
      const onClearError = jest.fn();
      const { rerender } = render(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          onRetry={onRetry}
          onClearError={onClearError}
        />
      );

      const button = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(button);
      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });
      fireEvent.click(button);
      await waitFor(() => {
        expect(onRecordingComplete).toHaveBeenCalledTimes(1);
      });

      rerender(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          onRetry={onRetry}
          transcriptionError={{ said: "transcription failed" }}
          onClearError={onClearError}
        />
      );

      await screen.findByText('audio.savedRecording');
      // Retry must NOT call onClearError — consumers bind it to a handler that
      // deletes the stored blob + persisted draft, which the retry needs.
      onClearError.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'audio.retryTranscription' }));

      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onClearError).not.toHaveBeenCalled();
      // The onRetry path returns before the onRecordingComplete fallback.
      expect(onRecordingComplete).toHaveBeenCalledTimes(1);
    });

    it('should automatically stop recording after maxDuration plus grace period', async () => {
      jest.useFakeTimers();
      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} maxDuration={5} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      // Fast-forward time through maxDuration (5s) + grace period + buffer
      const totalWaitTime = 5 + getAudioGracePeriod() + 2;
      for (let i = 0; i < totalWaitTime; i++) {
        await act(async () => {
          jest.advanceTimersByTime(1000);
          await Promise.resolve();
        });
      }

      await waitFor(() => {
        expect(onRecordingComplete).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    it('shows the grace-period countdown before stopping', async () => {
      jest.useFakeTimers();
      process.env.NEXT_PUBLIC_AUDIO_GRACE_PERIOD = '2';

      const onRecordingComplete = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} maxDuration={2} />);

      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));

      await waitFor(() => {
        expect(screen.getByText('0:02')).toBeInTheDocument();
      });

      await act(async () => {
        jest.advanceTimersByTime(2000);
      });

      expect(screen.getByText('2')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(screen.getByText('1')).toBeInTheDocument();

      await act(async () => {
        jest.advanceTimersByTime(1000);
      });

      await waitFor(() => {
        expect(onRecordingComplete).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });
  });

  describe('Progress Indicator', () => {
    it('should show circular progress when recording', async () => {
      const onRecordingComplete = jest.fn();
      const { container } = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      // Check for SVG progress circle
      const progressCircles = container.querySelectorAll('circle');
      expect(progressCircles.length).toBeGreaterThan(0);
    });
  });


  describe('Recorder lifetime and replacement failures', () => {
    it('offers Cancel during pending permission and retires the late microphone grant', async () => {
      let resolveStream: ((stream: MediaStream) => void) | undefined;
      mockGetUserMedia.mockReturnValueOnce(new Promise<MediaStream>(resolve => { resolveStream = resolve; }));
      const lateTrackStop = jest.fn();
      const onRecordingComplete = jest.fn();
      const onError = jest.fn();
      const onClearError = jest.fn();
      render(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          onError={onError}
          onClearError={onClearError}
        />
      );

      const recordButton = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(recordButton);
      await waitFor(() => expect(recordButton).toBeDisabled());
      const cancelButton = screen.queryByRole('button', { name: 'audio.cancelRecording' });
      if (cancelButton) fireEvent.click(cancelButton);
      const resetAfterCancel = !recordButton.hasAttribute('disabled') &&
        !recordButton.classList.contains('bg-amber-700') &&
        !recordButton.classList.contains('bg-red-600');

      await act(async () => {
        resolveStream?.({ getTracks: () => [{ stop: lateTrackStop }] } as unknown as MediaStream);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect({
        cancelVisible: cancelButton !== null,
        resetAfterCancel,
        releasedRetiredStream: lateTrackStop.mock.calls.length,
        recorderStarts: mockMediaRecorderStart.mock.calls.length,
        completedRecordings: onRecordingComplete.mock.calls.length,
        lateErrors: onError.mock.calls.length,
        clearedRetrySource: onClearError.mock.calls.length,
      }).toEqual({
        cancelVisible: true,
        resetAfterCancel: true,
        releasedRetiredStream: 1,
        recorderStarts: 0,
        completedRecordings: 0,
        lateErrors: 0,
        clearedRetrySource: 0,
      });
    });

    it('keeps the previous playable source while Record Again permission is pending and canceled', async () => {
      const onRecordingComplete = jest.fn();
      const onError = jest.fn();
      const onClearError = jest.fn();
      const { rerender } = render(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          onError={onError}
          onClearError={onClearError}
        />
      );
      const recordButton = screen.getByRole('button', { name: 'audio.newRecording' });
      fireEvent.click(recordButton);
      await waitFor(() => expect(recordButton).toHaveClass('bg-red-600'));
      fireEvent.click(recordButton);
      await waitFor(() => expect(onRecordingComplete).toHaveBeenCalledTimes(1));
      const originalBlob = onRecordingComplete.mock.calls[0][0] as Blob;

      rerender(
        <FocusRecorderButton
          onRecordingComplete={onRecordingComplete}
          onError={onError}
          onClearError={onClearError}
          transcriptionError={{ said: 'transcription failed' }}
        />
      );
      await screen.findByText('audio.savedRecording');
      onClearError.mockClear();
      mockMediaRecorderStart.mockClear();

      let resolveStream: ((stream: MediaStream) => void) | undefined;
      mockGetUserMedia.mockReturnValueOnce(new Promise<MediaStream>(resolve => { resolveStream = resolve; }));
      const lateTrackStop = jest.fn();
      fireEvent.click(screen.getByRole('button', { name: 'audio.recordAgain' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'audio.newRecording' })).toBeDisabled());
      const cancelButton = screen.queryByRole('button', { name: 'audio.cancelRecording' });
      const sourceWhilePending = screen.queryByLabelText('audio.playRecording')?.getAttribute('src') ?? null;
      if (cancelButton) fireEvent.click(cancelButton);
      const resetAfterCancel = !screen.getByRole('button', { name: 'audio.newRecording' }).hasAttribute('disabled') &&
        !screen.getByRole('button', { name: 'audio.newRecording' }).classList.contains('bg-amber-700') &&
        !screen.getByRole('button', { name: 'audio.newRecording' }).classList.contains('bg-red-600');

      await act(async () => {
        resolveStream?.({ getTracks: () => [{ stop: lateTrackStop }] } as unknown as MediaStream);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect({
        cancelVisible: cancelButton !== null,
        resetAfterCancel,
        sourceWhilePending,
        sourceAfterCancelAndLateGrant: screen.queryByLabelText('audio.playRecording')?.getAttribute('src') ?? null,
        originalBlobRetained: onRecordingComplete.mock.calls[0]?.[0] === originalBlob,
        releasedRetiredStream: lateTrackStop.mock.calls.length,
        replacementRecorderStarts: mockMediaRecorderStart.mock.calls.length,
        completedRecordings: onRecordingComplete.mock.calls.length,
        clearedRetrySource: onClearError.mock.calls.length,
        lateErrors: onError.mock.calls.length,
      }).toEqual({
        cancelVisible: true,
        resetAfterCancel: true,
        sourceWhilePending: 'blob:focus-recording',
        sourceAfterCancelAndLateGrant: 'blob:focus-recording',
        originalBlobRetained: true,
        releasedRetiredStream: 1,
        replacementRecorderStarts: 0,
        completedRecordings: 1,
        clearedRetrySource: 0,
        lateErrors: 0,
      });
    });

    it('releases a microphone stream that resolves after unmount without starting it', async () => {
      let resolveStream: ((stream: MediaStream) => void) | undefined;
      mockGetUserMedia.mockReturnValueOnce(new Promise<MediaStream>(resolve => { resolveStream = resolve; }));
      const trackStop = jest.fn();
      const onError = jest.fn();
      const { unmount } = render(
        <FocusRecorderButton onRecordingComplete={jest.fn()} onError={onError} />
      );

      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'audio.newRecording' })).toBeDisabled());

      await act(async () => {
        unmount();
        resolveStream?.({ getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect({
        releasedLateStream: trackStop.mock.calls.length,
        recorderStarts: mockMediaRecorderStart.mock.calls.length,
        lateErrors: onError.mock.calls.length,
      }).toEqual({ releasedLateStream: 1, recorderStarts: 0, lateErrors: 0 });
    });

    it('does not report a microphone rejection that arrives after unmount', async () => {
      let rejectPermission: ((error: Error) => void) | undefined;
      mockGetUserMedia.mockReturnValueOnce(new Promise<MediaStream>((_resolve, reject) => { rejectPermission = reject; }));
      const onError = jest.fn();
      const { unmount } = render(
        <FocusRecorderButton onRecordingComplete={jest.fn()} onError={onError} />
      );

      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'audio.newRecording' })).toBeDisabled());

      await act(async () => {
        unmount();
        rejectPermission?.(new Error('permission rejected after unmount'));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(onError).not.toHaveBeenCalled();
    });

    it.each(['permission', 'construction', 'start'] as const)(
      'keeps the previous playable recording and retry source after a failed Record Again (%s)',
      async failure => {
        const onRecordingComplete = jest.fn();
        const onError = jest.fn();
        const onClearError = jest.fn();
        const { rerender } = render(
          <FocusRecorderButton
            onRecordingComplete={onRecordingComplete}
            onError={onError}
            onClearError={onClearError}
          />
        );
        const recordButton = screen.getByRole('button', { name: 'audio.newRecording' });
        fireEvent.click(recordButton);
        await waitFor(() => expect(recordButton).toHaveClass('bg-red-600'));
        fireEvent.click(recordButton);
        await waitFor(() => expect(onRecordingComplete).toHaveBeenCalledTimes(1));
        const originalBlob = onRecordingComplete.mock.calls[0][0] as Blob;

        rerender(
          <FocusRecorderButton
            onRecordingComplete={onRecordingComplete}
            onError={onError}
            onClearError={onClearError}
            transcriptionError={{ said: 'transcription failed' }}
          />
        );
        await screen.findByText('audio.savedRecording');
        onClearError.mockClear();

        if (failure === 'permission') {
          mockGetUserMedia.mockRejectedValueOnce(new Error('permission denied'));
        } else if (failure === 'construction') {
          (global as typeof globalThis & { MediaRecorder: unknown }).MediaRecorder = class {
            constructor() { throw new Error('MediaRecorder construction failed'); }
          } as unknown as typeof MediaRecorder;
        } else {
          mockMediaRecorderStart.mockImplementationOnce(() => { throw new Error('MediaRecorder start failed'); });
        }

        fireEvent.click(screen.getByRole('button', { name: 'audio.recordAgain' }));
        await waitFor(() => expect(onError).toHaveBeenCalled());
        const playable = screen.queryByLabelText('audio.playRecording');
        const afterFailedReplacement = {
          playableSource: playable?.getAttribute('src') ?? null,
          clearedParentRetrySource: onClearError.mock.calls.length,
        };

        expect({
          ...afterFailedReplacement,
          originalRecordingCallbackCount: onRecordingComplete.mock.calls.length,
          originalBlobWasRecorded: originalBlob instanceof Blob,
        }).toEqual({
          playableSource: 'blob:focus-recording',
          clearedParentRetrySource: 0,
          originalRecordingCallbackCount: 1,
          originalBlobWasRecorded: true,
        });
      }
    );
  });

  describe('Error Handling', () => {
    it('should handle microphone permission error', async () => {
      mockGetUserMedia.mockRejectedValueOnce(new Error('Permission denied'));

      const onError = jest.fn();
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} onError={onError} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(onError).toHaveBeenCalledWith({ key: 'errors.microphoneUnavailable' });
      });
    });

    it('should show alert if no error handler provided', async () => {
      mockGetUserMedia.mockRejectedValueOnce(new Error('Permission denied'));

      const alertSpy = jest.spyOn(window, 'alert').mockImplementation();
      render(<FocusRecorderButton onRecordingComplete={jest.fn()} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(alertSpy).toHaveBeenCalledWith('errors.microphoneUnavailable');
      });

      alertSpy.mockRestore();
    });
  });

  describe('Cleanup', () => {
    it('should cleanup resources on unmount', async () => {
      const onRecordingComplete = jest.fn();
      const { unmount } = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      unmount();

      expect(mockStop).toHaveBeenCalled();
    });

    it('should cleanup timer on unmount', async () => {
      jest.useFakeTimers();
      const clearIntervalSpy = jest.spyOn(global, 'clearInterval');

      const onRecordingComplete = jest.fn();
      const { unmount } = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);

      const button = screen.getByRole('button');
      fireEvent.click(button);

      await waitFor(() => {
        expect(button).toHaveClass('bg-red-600');
      });

      unmount();

      expect(clearIntervalSpy).toHaveBeenCalled();

      clearIntervalSpy.mockRestore();
      jest.useRealTimers();
    });
  });

  describe('Processing State', () => {
    it('should show processing state with spinner', () => {
      const { container } = render(
        <FocusRecorderButton onRecordingComplete={jest.fn()} isProcessing={true} />
      );

      const button = screen.getByRole('button');
      expect(button).toHaveClass('bg-blue-600');

      // Check for spinner
      const spinner = container.querySelector('.animate-spin');
      expect(spinner).toBeInTheDocument();
    });
  });

  describe('A take is handed over whatever the host does meanwhile', () => {
    const stream = () => ({ getTracks: () => [{ stop: mockStop }] });
    const startAndStop = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      fireEvent.click(await screen.findByRole('button', { name: 'audio.stopRecording' }));
    };

    it('gives the audio even when the screen is left before the browser has finished it', async () => {
      mockGetUserMedia.mockResolvedValue(stream());
      const onRecordingComplete = jest.fn();
      const { unmount } = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);
      await startAndStop();
      unmount();
      await waitFor(() => expect(onRecordingComplete).toHaveBeenCalledWith(expect.any(Blob)));
    });

    it('hands over what was said when the screen is left in the middle of a recording, and nothing after «Cancel»', async () => {
      mockGetUserMedia.mockResolvedValue(stream());
      const onRecordingComplete = jest.fn();
      const left = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);
      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      await screen.findByRole('button', { name: 'audio.stopRecording' });
      left.unmount();
      await waitFor(() => expect(onRecordingComplete).toHaveBeenCalledTimes(1));

      const cancelled = render(<FocusRecorderButton onRecordingComplete={onRecordingComplete} />);
      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      fireEvent.click(await screen.findByRole('button', { name: 'audio.cancelRecording' }));
      cancelled.unmount();
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      expect(onRecordingComplete).toHaveBeenCalledTimes(1);
    });

    it('keeps «Stop» when the allowance runs out during the recording', async () => {
      mockGetUserMedia.mockResolvedValue(stream());
      const { rerender } = render(<FocusRecorderButton onRecordingComplete={jest.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      await screen.findByRole('button', { name: 'audio.stopRecording' });
      rerender(<FocusRecorderButton onRecordingComplete={jest.fn()} disabled />);
      expect(screen.getByRole('button', { name: 'audio.stopRecording' })).toBeEnabled();
    });

    it('offers the failed take, not the last one recorded, and not over a recording that is on', async () => {
      mockGetUserMedia.mockResolvedValue(stream());
      const failed = new Blob(['failed first take'], { type: 'audio/webm' });
      const createObjectURL = jest.spyOn(URL, 'createObjectURL');
      const props = { onRecordingComplete: jest.fn(), onRetry: jest.fn() };
      const { rerender } = render(<FocusRecorderButton {...props} />);
      await startAndStop();
      await waitFor(() => expect(props.onRecordingComplete).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByRole('button', { name: 'audio.newRecording' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'audio.newRecording' }));
      await screen.findByRole('button', { name: 'audio.stopRecording' });

      rerender(<FocusRecorderButton {...props} transcriptionError={{ key: 'errors.audioProcessing' }} failedAudio={failed} />);
      expect(screen.queryByText('errors.audioProcessing')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'audio.stopRecording' }));
      expect(await screen.findByText('errors.audioProcessing')).toBeInTheDocument();
      expect(createObjectURL).toHaveBeenLastCalledWith(failed);
    });
  });
});

describe('a circle that shows the work on what was said', () => {
  const circle = () => screen.getByRole('button', { name: 'audio.newRecording' });

  it('turns blue and spins while the words are on their way, and is free for the next recording', async () => {
    const view = render(<FocusRecorderButton onRecordingComplete={jest.fn()} inviting inWork={1} />);
    expect(circle()).toHaveClass('bg-blue-600');
    expect(circle().querySelector('.animate-spin')).toBeInTheDocument();
    expect(circle()).toBeEnabled();
    view.rerender(<FocusRecorderButton onRecordingComplete={jest.fn()} inviting inWork={0} />);
    expect(circle()).toHaveClass('bg-green-700');
    expect(circle().querySelector('.animate-spin')).not.toBeInTheDocument();
  });

  it('does the same on the small circle, and says how many takes wait', () => {
    const view = render(<FocusRecorderButton onRecordingComplete={jest.fn()} size="small" inWork={1} />);
    expect(circle()).toHaveClass('bg-blue-600');
    expect(screen.queryByTestId('takes-in-work')).not.toBeInTheDocument();
    view.rerender(<FocusRecorderButton onRecordingComplete={jest.fn()} size="small" inWork={2} />);
    expect(screen.getByTestId('takes-in-work')).toHaveTextContent('2');
    view.rerender(<FocusRecorderButton onRecordingComplete={jest.fn()} size="small" inWork={0} />);
    expect(circle()).toHaveClass('bg-gray-500');
  });

  it('has no hint over the microphone there, and keeps it on the small ones', () => {
    const view = render(<FocusRecorderButton onRecordingComplete={jest.fn()} inviting />);
    expect(circle()).not.toHaveAttribute('title');
    view.rerender(<FocusRecorderButton onRecordingComplete={jest.fn()} />);
    expect(circle()).toHaveAttribute('title', 'audio.newRecording');
  });
});
