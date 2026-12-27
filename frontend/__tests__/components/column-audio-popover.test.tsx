import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { toast } from 'sonner';

jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/utils/recordingDraftStore', () => ({
  ...jest.requireActual('@/utils/recordingDraftStore'),
  saveRecordingDraft: jest.fn(async (input: { id: string }) => input.id),
  deleteRecordingDraft: jest.fn(async () => undefined),
  listRecordingDrafts: jest.fn(async () => []),
  subscribeRecordingDrafts: () => () => undefined,
}));

// Stub @hello-pangea/dnd (used only in focus mode which we don't test here)
jest.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children }: any) => <>{children}</>,
  Droppable: ({ children }: any) => children({ provided: { droppableProps: {}, innerRef: jest.fn() } }),
  Draggable: ({ children }: any) => children({ providedDraggable: { draggableProps: {}, dragHandleProps: {}, innerRef: jest.fn() }, snapshot: { isDragging: false } })
}));

// Mock the AudioRecorder to a lightweight component we can assert on
jest.mock('@/components/AudioRecorder', () => ({
  AudioRecorder: (props: any) => (
    <div
      data-testid="audio-recorder-stub"
      data-autostart={String(!!props.autoStart)}
    >
      <button type="button" onClick={() => props.onRecordingComplete?.(new Blob(['audio'], { type: 'audio/webm' }))}>
        Complete audio
      </button>
      <button type="button" onClick={() => props.onError?.({ key: 'errors.microphoneUnavailable' })}>
        Microphone error
      </button>
    </div>
  )
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

// Import after mocks
import Column from '@/components/Column';
import { thoughtRecordings } from '@test-utils/thoughtRecordings';

describe('Column mic popover and focus button', () => {
  const baseProps = {
    items: [],
    title: 'Main',
    onEdit: jest.fn(),
    outlinePoints: [],
    isFocusMode: false,
    thoughtsPerSermonPoint: {},
  };

  it('shows focus button for main and conclusion', () => {
    const { rerender } = render(
      <Column id="main" showFocusButton={true} onToggleFocusMode={jest.fn()} {...baseProps} />
    );
    // Title attribute is a translation key in tests
    expect(screen.getByTitle('structure.focusMode')).toBeInTheDocument();

    rerender(<Column id="conclusion" showFocusButton={true} onToggleFocusMode={jest.fn()} {...baseProps} />);
    expect(screen.getByTitle('structure.focusMode')).toBeInTheDocument();
  });

  it('renders mic button and opens popover with autoStart=true', () => {
    render(
      <Column
        id="main"
        sermonId="sermon-1"
        showFocusButton={true}
        voice={thoughtRecordings()}
        {...baseProps}
      />
    );

    const micBtn = screen.getByTitle('structure.recordAudio');
    expect(micBtn).toBeInTheDocument();

    fireEvent.click(micBtn);

    // Popover content (our stub) should be present
    const recorder = screen.getByTestId('audio-recorder-stub');
    expect(recorder).toBeInTheDocument();
    expect(recorder.getAttribute('data-autostart')).toBe('true');
  });

  it('closes the popover on outside click, and right after a take: the next press starts the next recording', () => {
    const voice = thoughtRecordings();
    render(<Column id="main" sermonId="sermon-1" showFocusButton={true} voice={voice} {...baseProps} />);

    fireEvent.click(screen.getByTitle('structure.recordAudio'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('audio-recorder-stub')).not.toBeInTheDocument();

    for (let take = 1; take <= 2; take += 1) {
      fireEvent.click(screen.getByTitle('structure.recordAudio'));
      fireEvent.click(screen.getByRole('button', { name: 'Complete audio' }));
      expect(screen.queryByTestId('audio-recorder-stub')).not.toBeInTheDocument();
      expect(voice.enqueue).toHaveBeenCalledTimes(take);
    }
    expect(voice.enqueue).toHaveBeenLastCalledWith(expect.any(Blob), { sectionId: 'main' });
  });

  it('shows the section its takes on their way and leaves out those of its points and of other sections', () => {
    const take = (id: string, sectionId: string, pointId?: string) => ({ id, recordedAt: 1, state: 'waiting' as const,
      place: { context: 'outline' as const, contextId: '', destination: { sectionId, pointId } },
      thoughtPlace: { section: sectionId as 'main', pointId } });
    render(<Column id="main" sermonId="sermon-1" {...baseProps} outlinePoints={[{ id: 'point', text: 'Point' }]}
      voice={thoughtRecordings({ takes: [take('own', 'main'), take('point-take', 'main', 'point'), take('other', 'conclusion')] })} />);
    expect(screen.getAllByRole('status').map(row => row.dataset.testid)).toEqual(['incoming-take-own', 'incoming-take-point-take']);
  });

  it('says a microphone failure aloud: there is no recording to offer again', () => {
    render(<Column id="main" sermonId="sermon-1" showFocusButton={true} voice={thoughtRecordings()} {...baseProps} />);
    fireEvent.click(screen.getByTitle('structure.recordAudio'));
    fireEvent.click(screen.getByRole('button', { name: 'Microphone error' }));
    expect(toast.error).toHaveBeenCalledWith('errors.microphoneUnavailable');
  });
});
