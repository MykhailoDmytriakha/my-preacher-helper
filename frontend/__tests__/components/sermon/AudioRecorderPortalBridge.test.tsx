import { act, render, screen } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';

import AudioRecorderPortalBridge from '@/components/sermon/AudioRecorderPortalBridge';

describe('AudioRecorderPortalBridge', () => {
  const RecorderMock = ({
    splitLeft,
    disabled,
    enableAudioLevelMonitoring,
  }: {
    splitLeft?: React.ReactNode;
    disabled?: boolean;
    enableAudioLevelMonitoring?: boolean;
  }) => (
    <div>
      <div data-testid="recorder-disabled">{String(Boolean(disabled))}</div>
      <div data-testid="recorder-audio-level-monitoring">{String(Boolean(enableAudioLevelMonitoring))}</div>
      {splitLeft}
    </div>
  );

  const commonProps = {
    RecorderComponent: RecorderMock,
    portalTarget: null as HTMLDivElement | null,
    onRecordingComplete: jest.fn(),
    isProcessing: false,
    onRetry: jest.fn(),
    retryCount: 0,
    maxRetries: 3,
    transcriptionError: null,
    onClearError: jest.fn(),
    hideKeyboardShortcuts: false,
    onOpenCreateModal: jest.fn(),
    manualThoughtTitle: 'Add manual thought',
  };

  it('keeps split button visible but disabled in read-only mode and disables recorder start side', () => {
    render(
      <AudioRecorderPortalBridge
        {...commonProps}
        isReadOnly
      />
    );

    expect(screen.getByTestId('recorder-disabled')).toHaveTextContent('true');
    expect(screen.getByTestId('recorder-audio-level-monitoring')).toHaveTextContent('false');
    expect(screen.getByTitle('Add manual thought')).toBeDisabled();
  });

  it('keeps split button enabled in writable mode and recorder remains enabled', () => {
    render(
      <AudioRecorderPortalBridge
        {...commonProps}
        isReadOnly={false}
      />
    );

    expect(screen.getByTestId('recorder-disabled')).toHaveTextContent('false');
    expect(screen.getByTitle('Add manual thought')).toBeEnabled();
  });

  /**
   * A REASON TO REFUSE ADDS TO THE OTHERS; IT DOES NOT REPLACE THEM.
   *
   * These read `isRecorderDisabled ?? isReadOnly`, so a caller that answered the question at
   * all — including with "no" — silently switched the read-only rule off. The sermon screen
   * was about to gain a usage gate and would have lost its offline gate in the same line.
   */
  it('keeps the read-only refusal when a caller also answers about usage', () => {
    render(
      <AudioRecorderPortalBridge
        {...commonProps}
        isReadOnly
        isRecorderDisabled={false}
        isManualDisabled={false}
      />
    );

    expect(screen.getByTestId('recorder-disabled')).toHaveTextContent('true');
    expect(screen.getByTitle('Add manual thought')).toBeDisabled();
  });

  it('refuses on the usage gate alone when the screen is otherwise writable', () => {
    render(
      <AudioRecorderPortalBridge
        {...commonProps}
        isReadOnly={false}
        isRecorderDisabled
        recorderTitle="settings.usage.aiUsageExhausted"
      />
    );

    expect(screen.getByTestId('recorder-disabled')).toHaveTextContent('true');
    // The manual thought costs nothing, so it stays available.
    expect(screen.getByTitle('Add manual thought')).toBeEnabled();
  });

  it('renders into portal target and reacts to ResizeObserver updates', () => {
    const portalTarget = document.createElement('div');
    document.body.appendChild(portalTarget);

    const disconnect = jest.fn();
    const observe = jest.fn((element: Element) => {
      expect(element).toBeInstanceOf(HTMLDivElement);
      observerCallback?.([{ contentRect: { height: 222 } } as ResizeObserverEntry], {} as ResizeObserver);
    });
    let observerCallback:
      | ((entries: ResizeObserverEntry[], observer: ResizeObserver) => void)
      | null = null;

    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: jest.fn().mockImplementation((cb: (entries: ResizeObserverEntry[], observer: ResizeObserver) => void) => {
        observerCallback = cb;
        return { observe, disconnect };
      }),
    });

    const { unmount } = render(
      <AudioRecorderPortalBridge
        {...commonProps}
        portalTarget={portalTarget}
        isReadOnly={false}
      />
    );

    expect(portalTarget).toHaveTextContent('false');
    expect(observe).toHaveBeenCalled();

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('stands at its full height at once when its hidden place is shown again', () => {
    const portalTarget = document.createElement('div');
    document.body.appendChild(portalTarget);
    let measure: (width: number, height: number) => void = () => undefined;
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: jest.fn().mockImplementation((cb: (entries: ResizeObserverEntry[]) => void) => {
        measure = (width, height) => act(() => cb([{ contentRect: { width, height } } as ResizeObserverEntry]));
        return { observe: jest.fn(), disconnect: jest.fn() };
      }),
    });
    const { unmount } = render(<AudioRecorderPortalBridge {...commonProps} portalTarget={portalTarget} isReadOnly={false} />);
    const box = portalTarget.firstElementChild as HTMLElement;

    // Mounted out of sight, then shown.
    measure(0, 0);
    measure(370, 56);
    expect(box.style.height).toBe('56px');
    expect(box.style.overflow).not.toBe('hidden');

    // Hidden: the box keeps its height, so showing it again moves nothing.
    measure(0, 0);
    expect(box.style.height).toBe('56px');
    measure(270, 80);
    expect(box.style.height).toBe('80px');
    expect(box.style.overflow).not.toBe('hidden');

    // In sight, a change of the content still glides.
    measure(270, 140);
    expect(box.style.overflow).toBe('hidden');
    unmount();
    portalTarget.remove();
  });
});
