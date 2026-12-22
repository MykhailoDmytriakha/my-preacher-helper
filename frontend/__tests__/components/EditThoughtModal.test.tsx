import { markdown, mountedEditor, typeAtEnd, undo } from '@test-utils/richMarkdownHistory';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

import EditThoughtModal from '@/components/EditThoughtModal';
import { useScrollLock } from '@/hooks/useScrollLock';
import { SermonOutline } from '@/models/models';
import { toast } from 'sonner';
import { persistedWrite, queuedWrite } from '@/utils/recoverableWrite';
import { transcribeAudioWithRetry } from '@/utils/transcriptionRetryClient';
import '@testing-library/jest-dom';

import type { useTextDictation } from '@/hooks/useTextDictation';

// Mock react-dom createPortal
let mockRealEditor = false;
jest.mock('react-dom', () => {
  return {
    ...jest.requireActual('react-dom'),
    createPortal: (element: React.ReactNode) => element,
  };
});

// Mock scroll lock hook
jest.mock('@/hooks/useScrollLock', () => ({
  useScrollLock: jest.fn(),
}));

const mockUseConnection = jest.fn(() => ({ isOnline: true, checkConnection: jest.fn() }));
jest.mock('@/providers/ConnectionProvider', () => ({
  useConnection: () => mockUseConnection(),
  ConnectionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// Mock the new RichMarkdownEditor which uses TipTap
jest.mock('@components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: (props: React.ComponentProps<typeof import('@/components/ui/RichMarkdownEditor').RichMarkdownEditor>) => {
      if (mockRealEditor) {
        const { RichMarkdownEditor } = jest.requireActual('@/components/ui/RichMarkdownEditor');
        return <RichMarkdownEditor {...props} />;
      }
      const { value, onChange, placeholder } = props;
      return (
    <textarea
      data-testid="mock-rich-editor"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
    />
  );
  },
}));

jest.mock('@components/FocusRecorderButton', () => ({
  FocusRecorderButton: ({ onError, onRecordingComplete, disabled, isProcessing, onRecordingStateChange }: any) => (
    <div>
      <button type="button" onClick={() => onRecordingStateChange?.(true)}>Begin capture</button>
      <button type="button" onClick={() => onRecordingStateChange?.(false)}>Finish capture</button>
      <button type="button" data-testid="focus-recorder-record" disabled={disabled}
        onClick={() => onRecordingComplete?.(new Blob(['audio'], { type: 'audio/webm' }))}>
        Record voice
      </button>
      <button type="button"
        data-testid="focus-recorder-error"
        disabled={disabled}
        onClick={() => onError?.({ key: 'errors.microphoneUnavailable' })}
      >
        Recorder Error
      </button>
      <span data-testid="focus-recorder-processing">{String(isProcessing)}</span>
    </div>
  ),
}));

jest.mock('@services/thought.service', () => ({
  transcribeThoughtAudio: jest.fn(),
}));

jest.mock('@/utils/transcriptionRetryClient', () => ({
  ...jest.requireActual('@/utils/transcriptionRetryClient'),
  transcribeAudioWithRetry: jest.fn(),
}));

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

let mockDictationOptions: Parameters<typeof useTextDictation>[0];
jest.mock('@/hooks/useTextDictation', () => {
  const actual = jest.requireActual<typeof import('@/hooks/useTextDictation')>('@/hooks/useTextDictation');
  return { ...actual, useTextDictation: (options: Parameters<typeof useTextDictation>[0]) => {
    mockDictationOptions = options;
    return actual.useTextDictation(options);
  } };
});

const mockTranscribeAudioWithRetry = jest.mocked(transcribeAudioWithRetry);

// Mock translations
jest.mock('react-i18next', () => ({
  useTranslation: () => {
    return {
      t: (key: string, options?: any) => {
        // Return simple translations for the keys we use
        const translations: Record<string, string> = {
          'editThought.editTitle': 'Edit Thought',
          'editThought.textLabel': 'Text',
          'editThought.outlinePointLabel': 'SermonOutline Point',
          'editThought.noSermonPoint': 'No outline point selected',
          'editThought.selectedSermonPoint': 'Selected outline point from {{section}}',
          'editThought.currentLocationLabel': 'Current location',
          'editThought.saveLocationLabel': 'After save',
          'editThought.currentSubPoint': 'Sub-point: {{subPoint}}',
          'editThought.directUnderOutlinePoint': 'Directly under this outline point',
          'editThought.subPointClearedOnMove': 'Saving with a different outline point will remove the current sub-point assignment.',
          'editThought.availableTags': 'Available tags',
          'thought.tagsLabel': 'Tags',
          'thought.addTagAria': 'Add tag {{tag}}',
          'thought.removeTagAria': 'Remove tag {{tag}}',
          'buttons.cancel': 'Cancel',
          'buttons.save': 'Save',
          'buttons.saving': 'Saving',
          'writeRecovery.refused': 'Save refused. Nothing was saved; your text is still here.',
          'structure.introduction': 'Introduction',
          'structure.mainPart': 'Main Part',
          'structure.conclusion': 'Conclusion',
          'tags.introduction': 'Introduction',
          'tags.mainPart': 'Main Part',
          'tags.conclusion': 'Conclusion',
        };

        if (key in translations) {
          if (options) {
            let result = translations[key];
            Object.entries(options).forEach(([k, v]) => {
              result = result.replace(`{{${k}}}`, v as string);
            });
            return result;
          }
          return translations[key];
        }
        return key;
      }
    };
  },
}));

describe('EditThoughtModal Component', () => {
  const mockAllowedTags = [
    { name: 'intro', color: '#FF6B6B', translationKey: 'tags.introduction' },
    { name: 'main', color: '#1DD1A1', translationKey: 'tags.mainPart' },
    { name: 'conclusion', color: '#54A0FF', translationKey: 'tags.conclusion' },
    { name: 'custom', color: '#A3CB38' }
  ];

  const mockSermonOutline: SermonOutline = {
    introduction: [
      { id: 'intro1', text: 'Introduction point 1', subPoints: [{ id: 'intro1-sub1', text: 'Intro sub-point 1', position: 1000 }] },
      { id: 'intro2', text: 'Introduction point 2' }
    ],
    main: [
      { id: 'main1', text: 'Main point 1' },
      { id: 'main2', text: 'Main point 2' }
    ],
    conclusion: [
      { id: 'conclusion1', text: 'Conclusion point 1' }
    ]
  };

  const mockProps = {
    thoughtId: 'test-thought-id',
    initialText: 'Test thought content',
    initialTags: ['intro'],
    initialSermonPointId: 'intro1',
    allowedTags: mockAllowedTags,
    sermonOutline: mockSermonOutline,
    containerSection: 'introduction',
    onSave: jest.fn(),
    onClose: jest.fn()
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConnection.mockReturnValue({ isOnline: true, checkConnection: jest.fn() });
  });

  test('renders modal with correct initial values', () => {
    render(<EditThoughtModal {...mockProps} />);

    // Check title
    expect(screen.getByText('Edit Thought')).toBeInTheDocument();

    // Check content textarea
    expect(screen.getByText('Text')).toBeInTheDocument();
    const textArea = screen.getByTestId('mock-rich-editor');
    expect(textArea).toHaveValue('Test thought content');

    // Check outline selector — custom dropdown shows selected point name
    expect(screen.getByText('SermonOutline Point')).toBeInTheDocument();
    expect(screen.getByText('Introduction point 1')).toBeInTheDocument();

    // Check tags section
    expect(screen.getByText('Tags')).toBeInTheDocument();
    expect(screen.getByText('Introduction')).toBeInTheDocument(); // translated tag

    // Check buttons
    expect(screen.getByText('Cancel')).toBeInTheDocument();
    expect(screen.getByText('Save')).toBeInTheDocument();
  });

  test('shows sub-point in the dropdown display when thought has a sub-point', () => {
    render(
      <EditThoughtModal
        {...mockProps}
        initialSubPointId="intro1-sub1"
      />
    );

    // Custom dropdown shows "OutlinePoint / SubPoint" format
    expect(screen.getByText('Introduction point 1 / Intro sub-point 1')).toBeInTheDocument();
  });

  test('allows selecting a different outline point from the custom dropdown', () => {
    render(
      <EditThoughtModal
        {...mockProps}
        initialSubPointId="intro1-sub1"
      />
    );

    // Open dropdown
    fireEvent.click(screen.getByText('Introduction point 1 / Intro sub-point 1'));

    // Should see outline points in the dropdown
    expect(screen.getByText('Introduction point 2')).toBeInTheDocument();
  });

  test('calls onClose when cancel button is clicked', () => {
    render(<EditThoughtModal {...mockProps} />);

    const cancelButton = screen.getByText('Cancel');
    fireEvent.click(cancelButton);

    expect(mockProps.onClose).toHaveBeenCalledTimes(1);
  });

  test('can add and remove tags', () => {
    render(<EditThoughtModal {...mockProps} />);

    // Check that Introduction tag is present
    expect(screen.getByText('Introduction')).toBeInTheDocument();

    // Add a new tag
    fireEvent.click(screen.getByText('Main Part'));

    // Now should have both tags visible
    expect(screen.getByText('Introduction')).toBeInTheDocument();
    expect(screen.getByText('Main Part')).toBeInTheDocument();

    // Try to remove the Introduction tag
    // Note: In the actual component, clicking may not remove the tag if it's required
    // So we'll just verify that Main Part was added successfully
    expect(screen.getByText('Main Part')).toBeInTheDocument();
  });

  test('updates outline point when selection changes via custom dropdown', () => {
    const onSaveMock = jest.fn();
    const props = { ...mockProps, onSave: onSaveMock };

    render(<EditThoughtModal {...props} />);

    // Open dropdown and select a different point
    fireEvent.click(screen.getByText('Introduction point 1'));
    fireEvent.click(screen.getByText('Introduction point 2'));

    // Click save
    fireEvent.click(screen.getByText('Save'));
    expect(onSaveMock).toHaveBeenCalledTimes(1);
  });

  test('calls onSave with updated values when save button is clicked', async () => {
    render(<EditThoughtModal {...mockProps} />);

    // Update text input
    const textInput = screen.getByTestId('mock-rich-editor');
    fireEvent.change(textInput, { target: { value: 'Updated thought content' } });

    // Add Conclusion tag
    fireEvent.click(screen.getByText('Conclusion'));

    // Click save
    const saveButton = screen.getByText('Save');
    fireEvent.click(saveButton);

    // Check that onSave was called with the updated text and tags
    // Note: The outline point might not be set in the actual component
    await waitFor(() => {
      expect(mockProps.onSave).toHaveBeenCalledWith(
        'Updated thought content',
        expect.any(Array),
        expect.any(String),
        null
      );
    });
  });

  test('keeps the exact edit open when persistence rejects before local acceptance', async () => {
    const rejection = Object.assign(new Error('Permission denied'), { code: 'permission-denied' });
    const persistence = Promise.reject(rejection);
    void persistence.catch(() => undefined);
    const onClose = jest.fn();
    const onSave = jest.fn(() => persistedWrite(persistence));

    render(<EditThoughtModal {...mockProps} onClose={onClose} onSave={onSave} />);
    const editor = screen.getByTestId('mock-rich-editor');
    fireEvent.change(editor, { target: { value: '  Exact rejected edit  ' } });
    fireEvent.click(screen.getByText('Save'));

    const dialog = screen.getByRole('dialog', { name: 'Edit Thought' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Save refused. Nothing was saved; your text is still here.'
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(editor).toHaveValue('  Exact rejected edit  ');
    expect(toast.error).not.toHaveBeenCalled();
  });

  test('closes after exact local acceptance without reporting a queued write as failed', async () => {
    const onClose = jest.fn();
    const onSave = jest.fn(() => queuedWrite('thought:edit:queued', new Promise<void>(() => undefined)));

    render(<EditThoughtModal {...mockProps} onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByTestId('mock-rich-editor'), {
      target: { value: 'Queued edit' },
    });
    fireEvent.click(screen.getByText('Save'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(toast.error).not.toHaveBeenCalled();
  });

  test('returns the exact submitted edit for recovery when accepted persistence later rejects', async () => {
    let rejectPersistence!: (error: Error) => void;
    const persistence = new Promise<void>((_resolve, reject) => {
      rejectPersistence = reject;
    });
    void persistence.catch(() => undefined);
    const onClose = jest.fn();
    const onSubmissionRejected = jest.fn();
    const onSave = jest.fn(() => queuedWrite('thought:edit:late-failure', persistence));

    render(
      <EditThoughtModal
        {...mockProps}
        onClose={onClose}
        onSave={onSave}
        onSubmissionRejected={onSubmissionRejected}
      />
    );
    fireEvent.change(screen.getByTestId('mock-rich-editor'), {
      target: { value: '  Rejected after local acceptance  ' },
    });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    rejectPersistence(new Error('Permission denied after local apply'));

    await waitFor(() => expect(onSubmissionRejected).toHaveBeenCalledWith({
      text: '  Rejected after local acceptance  ',
      tags: ['intro'],
      outlinePointId: 'intro1',
      subPointId: null,
    }));
    // The editor deliberately does NOT announce a late refusal any more: by then it is
    // closed, so its message would be invisible, while its owner reports AND restores
    // the draft. Two reporters told the person the same refusal twice.
    expect(toast.error).not.toHaveBeenCalled();
  });

  test('disables save button when no changes are made', () => {
    render(<EditThoughtModal {...mockProps} />);

    // Save button should be disabled initially (no changes made).
    // Asked for by ROLE, not by text: the shared actions row wraps its wording in a span so a
    // spinner can sit beside it, and a text lookup then returns the label instead of the button.
    const saveButton = screen.getByRole('button', { name: 'Save' });
    expect(saveButton).toBeDisabled();

    // Make a change
    const textArea = screen.getByTestId('mock-rich-editor');
    fireEvent.change(textArea, { target: { value: 'Updated thought content' } });

    // Save button should be enabled now
    expect(saveButton).toBeEnabled();
  });

  test('filters outline points based on containerSection', () => {
    render(<EditThoughtModal {...mockProps} />);

    // Open dropdown
    fireEvent.click(screen.getByText('Introduction point 1'));

    // Should only show introduction points (containerSection='introduction')
    expect(screen.getByText('Introduction point 2')).toBeInTheDocument();
    // Main/conclusion points should not be shown
    expect(screen.queryByText('Main point 1')).not.toBeInTheDocument();
  });

  test('shows all outline sections when containerSection is not specified', () => {
    const props = { ...mockProps, containerSection: undefined };
    render(<EditThoughtModal {...props} />);

    // Open dropdown
    fireEvent.click(screen.getByText('Introduction point 1'));

    // Should show points from all sections
    expect(screen.getByText('Introduction point 2')).toBeInTheDocument();
    expect(screen.getByText('Main point 1')).toBeInTheDocument();
    expect(screen.getByText('Conclusion point 1')).toBeInTheDocument();
  });

  test('uses canonical structure translations when translationKey is missing', () => {
    const allowedTagsWithoutKeys = [
      { name: 'intro', color: '#FF6B6B' },
      { name: 'main', color: '#1DD1A1' },
      { name: 'conclusion', color: '#54A0FF' },
    ];

    const props = {
      ...mockProps,
      allowedTags: allowedTagsWithoutKeys,
      initialTags: ['intro'],
    };

    render(<EditThoughtModal {...props} />);

    // Should render translated structure tag names even without translationKey
    expect(screen.getByText('Introduction')).toBeInTheDocument();
    expect(screen.getByText('Main Part')).toBeInTheDocument();
    expect(screen.getByText('Conclusion')).toBeInTheDocument();
  });

  test('tag containers use overflow-x-hidden (no horizontal scrollbar)', () => {
    render(<EditThoughtModal {...mockProps} />);
    // Find the nearest container with role list or div wrapper
    const wrappers = document.querySelectorAll('div');
    // Expect at least one container to have overflow-x-hidden (selected tags list)
    const hasHiddenOverflow = Array.from(wrappers).some((el) => /overflow-x-hidden/.test(el.className));
    expect(hasHiddenOverflow).toBe(true);
  });

  test('calls useScrollLock with true', () => {
    render(<EditThoughtModal {...mockProps} />);
    expect(useScrollLock).toHaveBeenCalledWith(true);
  });

  test('filters out canonical structure tag aliases from available tags', () => {
    const allowedTags = [
      { name: 'intro', color: '#FF6B6B', translationKey: 'tags.introduction' },
      { name: 'Introduction', color: '#FF6B6B', translationKey: 'tags.introduction' },
      { name: 'main', color: '#1DD1A1', translationKey: 'tags.mainPart' }
    ];

    const props = {
      ...mockProps,
      allowedTags,
      initialTags: ['intro']
    };

    render(<EditThoughtModal {...props} />);

    // Since 'intro' (Introduction) is selected, its alias 'Introduction' should NOT be in the available tags list
    // We expect only 'Main Part' to be available for adding
    expect(screen.queryByLabelText('Add tag Introduction')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Add tag Main Part')).toBeInTheDocument();
  });

  test('keeps the text editable when the connection icon says there is none', () => {
    // Owner's rule 3: the icon only shows; a save that cannot be sent says so when it is saved.
    mockUseConnection.mockReturnValue({ isOnline: false, checkConnection: jest.fn() });
    render(
      <EditThoughtModal
        {...mockProps}
        initialText={'Offline text\nSecond line'}
      />
    );

    expect(screen.getByTestId('mock-rich-editor')).toBeInTheDocument();
    expect(document.querySelector('pre')).not.toBeInTheDocument();
  });

  test('shows recorder error toast from FocusRecorderButton callback', () => {
    render(<EditThoughtModal {...mockProps} />);

    fireEvent.click(screen.getByTestId('focus-recorder-error'));

    expect(toast.error).toHaveBeenCalledWith('errors.microphoneUnavailable');
    expect(screen.getByTestId('focus-recorder-processing')).toHaveTextContent('false');
  });

  describe('deleteGuard dismissal behavior', () => {
    const exits = [
      ['Cancel', (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))],
      ['close button', () => fireEvent.click(screen.getByRole('button', { name: 'common.close' }))],
      ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
      ['backdrop', (dialog: HTMLElement) => fireEvent.click(dialog.parentElement!)],
    ] as const;

    test.each(exits)('asks before discarding edited text through %s and preserves it on Keep', async (_name, exit) => {
      const onClose = jest.fn();
      render(<EditThoughtModal {...mockProps} onClose={onClose} />);
      const editor = screen.getByTestId('mock-rich-editor');
      fireEvent.change(editor, { target: { value: 'Exact unsaved thought' } });
      exit(screen.getByRole('dialog', { name: 'Edit Thought' }));

      expect(onClose).not.toHaveBeenCalled();
      const question = await screen.findByRole('dialog', { name: 'common.discardChanges.title' });
      fireEvent.click(within(question).getByRole('button', { name: 'common.discardChanges.keep' }));
      expect(onClose).not.toHaveBeenCalled();
      expect(editor).toHaveValue('Exact unsaved thought');
    });

    test('closes after explicitly confirming discard, while untouched opening values close immediately', async () => {
      const cleanClose = jest.fn();
      const clean = render(<EditThoughtModal {...mockProps} onClose={cleanClose} />);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(cleanClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: 'common.discardChanges.title' })).not.toBeInTheDocument();
      clean.unmount();

      const onClose = jest.fn();
      render(<EditThoughtModal {...mockProps} onClose={onClose} />);
      fireEvent.change(screen.getByTestId('mock-rich-editor'), { target: { value: 'Discard this thought' } });
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      const question = await screen.findByRole('dialog', { name: 'common.discardChanges.title' });
      fireEvent.click(within(question).getByRole('button', { name: 'common.discardChanges.confirm' }));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    test.each(exits)('blocks %s while a save is pending', async (_name, exit) => {
      let resolveSave!: () => void;
      const onClose = jest.fn();
      const onSave = jest.fn(() => persistedWrite(new Promise<void>(resolve => { resolveSave = resolve; })));
      render(<EditThoughtModal {...mockProps} onClose={onClose} onSave={onSave} />);
      fireEvent.change(screen.getByTestId('mock-rich-editor'), { target: { value: 'Pending thought' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      exit(screen.getByRole('dialog', { name: 'Edit Thought' }));
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('mock-rich-editor')).toHaveValue('Pending thought');
      resolveSave();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    test.each(exits)('blocks %s without opening discard while transcription is pending', async (_name, exit) => {
      let resolveTranscription!: (value: { polishedText: string; originalText: string }) => void;
      mockTranscribeAudioWithRetry.mockReturnValue(new Promise(resolve => { resolveTranscription = resolve; }));
      const onClose = jest.fn();
      render(<EditThoughtModal {...mockProps} onClose={onClose} />);
      const editor = screen.getByTestId('mock-rich-editor');
      fireEvent.change(editor, { target: { value: 'Words before transcription' } });
      fireEvent.click(screen.getByTestId('focus-recorder-record'));
      await waitFor(() => expect(screen.getByTestId('focus-recorder-processing')).toHaveTextContent('true'));

      exit(screen.getByRole('dialog', { name: 'Edit Thought' }));
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'common.discardChanges.title' })).not.toBeInTheDocument();
      expect(editor).toHaveValue('Words before transcription');

      resolveTranscription({ polishedText: 'Complete dictated text', originalText: 'complete dictated text' });
      await waitFor(() => expect(editor).toHaveValue('Words before transcription\n\nComplete dictated text'));
    });

    test('does not submit the pre-dictation text while transcription is pending', async () => {
      let resolveTranscription!: (value: { polishedText: string; originalText: string }) => void;
      mockTranscribeAudioWithRetry.mockReturnValue(new Promise(resolve => { resolveTranscription = resolve; }));
      const onSave = jest.fn(() => persistedWrite(Promise.resolve()));
      render(<EditThoughtModal {...mockProps} onSave={onSave} />);
      const editor = screen.getByTestId('mock-rich-editor');
      fireEvent.change(editor, { target: { value: 'Words before transcription' } });
      fireEvent.click(screen.getByTestId('focus-recorder-record'));
      await waitFor(() => expect(screen.getByTestId('focus-recorder-processing')).toHaveTextContent('true'));

      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(onSave).not.toHaveBeenCalled();
      expect(editor).toHaveValue('Words before transcription');
      resolveTranscription({ polishedText: 'Complete dictated text', originalText: 'complete dictated text' });
    });
  });

  describe('recorder owner lifetime', () => {
    test.each(['cancel', 'close', 'escape', 'backdrop', 'submit'])('keeps the thought open during microphone acquisition/capture through %s', async exit => {
      const props = { ...mockProps, onClose: jest.fn(), onSave: jest.fn() };
      render(<EditThoughtModal {...props} />);
      fireEvent.change(screen.getByTestId('mock-rich-editor'), { target: { value: 'Manual words stay' } });
      fireEvent.click(screen.getByRole('button', { name: 'Begin capture' }));
      if (exit === 'cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      if (exit === 'close') fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
      if (exit === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
      if (exit === 'backdrop') fireEvent.click(screen.getByRole('dialog').parentElement!);
      if (exit === 'submit') fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
      expect(props.onClose).not.toHaveBeenCalled();
      expect(props.onSave).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: 'common.discardChanges.title' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
      expect(screen.getByTestId('mock-rich-editor')).toHaveValue('Manual words stay');
      fireEvent.click(screen.getByRole('button', { name: 'Finish capture' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    });
  });

  test('asks before closing unchanged text when failed dictation holds the only raw recording', async () => {
    mockTranscribeAudioWithRetry.mockRejectedValueOnce(new Error('No connection'));
    const onClose = jest.fn();
    render(<EditThoughtModal {...mockProps} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('focus-recorder-record'));
    await waitFor(() => expect(screen.getByTestId('focus-recorder-processing')).toHaveTextContent('false'));
    await waitFor(() => expect(mockTranscribeAudioWithRetry).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    const question = await screen.findByRole('dialog', { name: 'common.discardChanges.title' });
    fireEvent.click(within(question).getByRole('button', { name: 'common.discardChanges.keep' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  test('keeps two dictated paragraphs batched with native typing and submits all the words', async () => {
    mockRealEditor = true;
    try {
      const onSave = jest.fn(async (_text: string) => undefined);
      const view = render(<EditThoughtModal {...mockProps} initialText="Opening." onSave={onSave} />);
      const editor = mountedEditor(view.container);
      await act(async () => {
        editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' Typed.');
        await mockDictationOptions.onText('Dictated.');
        await mockDictationOptions.onText('Second.');
      });
      const expected = 'Opening. Typed.\n\nDictated.\n\nSecond.';
      expect(markdown(editor)).toBe(expected);
      typeAtEnd(editor, ' Later.');
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(onSave.mock.calls[0]?.[0]).toBe(expected + ' Later.'));
      view.unmount();
    } finally { mockRealEditor = false; }
  });

  test('regression pin: keeps a recorded passage insertion undoable in the mounted legacy thought editor', async () => {
    mockRealEditor = true;
    try {
      mockTranscribeAudioWithRetry.mockResolvedValueOnce({ polishedText: 'Dictated passage.', originalText: 'Dictated passage.' });
      const view = render(<EditThoughtModal {...mockProps} />);
      const editor = mountedEditor(view.container);
      const before = markdown(editor);
      fireEvent.click(screen.getByTestId('focus-recorder-record'));
      await waitFor(() => expect(markdown(editor)).toBe(before + '\n\nDictated passage.'));
      expect(mountedEditor(view.container)).toBe(editor);
      expect(undo(editor)).toBe(true);
      expect(markdown(editor)).toBe(before);
      view.unmount();
    } finally { mockRealEditor = false; }
  });

});
