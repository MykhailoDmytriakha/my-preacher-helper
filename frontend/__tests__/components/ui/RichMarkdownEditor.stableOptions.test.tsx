import React, { useState } from 'react';
import { act, render } from '@testing-library/react';

import { RichMarkdownEditor } from '@/components/ui/RichMarkdownEditor';
import { useEditorOwnedText } from '@/components/ui/useEditorOwnedText';

import type { Editor } from '@tiptap/core';

jest.mock('@/components/ui/RichMarkdownToolbar', () => ({ RichMarkdownToolbar: () => null }));

// BUG-20261013-note-editor-update-loop: the study-note editor handed Tiptap fresh extension and
// editor-prop objects on every render, so each keystroke that re-rendered the page also ran
// `Editor.setOptions` (ProseMirror `setProps` + `updateState`) while the browser could still own the input.
function Page({ onRender }: { onRender: () => void }) {
  const owner = useEditorOwnedText('');
  onRender();
  return <RichMarkdownEditor ownedBy={owner.ownedBy} placeholder="Write" />;
}

it('does not reconfigure the note editor when the page re-renders around it', () => {
  let renders = 0;
  const view = render(<Page onRender={() => { renders += 1; }} />);
  const editor = view.container.querySelector<HTMLElement & { editor: Editor }>('[contenteditable=true]')!.editor;
  const setOptions = jest.spyOn(editor, 'setOptions');
  const before = renders;
  for (let i = 0; i < 20; i += 1) {
    act(() => { editor.view.dispatch(editor.state.tr.insertText('a', editor.state.doc.content.size - 1)); });
  }
  expect(renders - before).toBeGreaterThanOrEqual(20);
  expect(editor.getText()).toBe('a'.repeat(20));
  expect(setOptions).not.toHaveBeenCalled();
});

it('does not reconfigure a buffered editor either', () => {
  function Buffered() {
    const [value, setValue] = useState('');
    return <RichMarkdownEditor value={value} onChange={setValue} placeholder="Write" />;
  }
  const view = render(<Buffered />);
  const editor = view.container.querySelector<HTMLElement & { editor: Editor }>('[contenteditable=true]')!.editor;
  const setOptions = jest.spyOn(editor, 'setOptions');
  for (let i = 0; i < 20; i += 1) {
    act(() => { editor.view.dispatch(editor.state.tr.insertText('a', editor.state.doc.content.size - 1)); });
  }
  expect(setOptions).not.toHaveBeenCalled();
});
