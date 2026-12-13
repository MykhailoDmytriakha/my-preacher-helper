import { act, fireEvent, screen } from '@testing-library/react';
import { chooseNotice, finish, hasNoteQuestion, md, phoneSave, settle, start, stand } from '@test-utils/noteOrdering';
import { noteRef } from '@test-utils/deviceWorld';

import type { Editor } from '@tiptap/core';

/**
 * «Keep my changes» on the real note page, with the real engine and an in-process server: the comparison on the screen shows
 * exactly the words each button saves, and the button keeps the LATEST words typed, not the Save that raised the question.
 */
type FieldName = 'title' | 'text';
/** The saved words the page opens with, per field. */
const opening: Record<FieldName, string> = { title: 'Original', text: 'Opening' };
const titleInput = () => screen.getByLabelText('studiesWorkspace.titlePlaceholder') as HTMLInputElement;
const replaceBody = (text: string, editor: Editor = stand.editor) =>
  act(() => { editor.view.dispatch(editor.state.tr.insertText(text, 1, editor.state.doc.content.size - 1)); });
const type = (field: FieldName, words: string) => field === 'title'
  ? act(() => { fireEvent.change(titleInput(), { target: { value: words } }); })
  : replaceBody(words);
const shown = (field: FieldName) => field === 'title' ? titleInput().value : md().trim();
const server = async (field: FieldName) => {
  const value = (await stand.world.snapshot(noteRef)).value!;
  return value[field === 'title' ? 'title' : 'content'] as string;
};
/** What the comparison on the screen offers as «mine» and «saved», per compared field. */
const comparison = () => ({
  mine: screen.queryAllByLabelText('dataSync.yourVersion').map(element => element.textContent),
  saved: screen.queryAllByLabelText('dataSync.storedVersion').map(element => element.textContent),
});
async function otherDeviceSaves(field: FieldName, words: string) {
  const content = (await stand.world.snapshot(noteRef)).value!.content as string;
  await phoneSave(field === 'text' ? words : content, field === 'title' ? { title: words } as never : {});
}
async function unsent() {
  const recoverable = await stand.laptop.run(() => stand.laptop.engine.listRecoverable());
  return { questions: await stand.world.questions(), recoverable: recoverable.length,
    panel: screen.queryAllByRole('combobox', { name: 'dataSync.recoveryLabel' }).length };
}
/** Offline: A, a pause (autosave), B. Another device saves P. The connection returns and the comparison appears. */
async function reachComparison(field: FieldName, { pauseAfterB = true }: { pauseAfterB?: boolean } = {}) {
  await start(opening.text);
  stand.laptop.goOffline();
  type(field, 'Words A');
  await settle(1600);
  type(field, 'Words B');
  if (pauseAfterB) await settle(1600);
  await otherDeviceSaves(field, 'Words P');
  await stand.laptop.goOnline();
  await settle(1600);
  await finish();
}

describe.each<FieldName>(['title', 'text'])('note %s: «Keep my changes» on the page', field => {
  it.each([true, false])('shows B and P, keeps B, asks nothing more (B saved before the connection returned: %s)', async pauseAfterB => {
    await reachComparison(field, { pauseAfterB });
    expect(hasNoteQuestion()).toBe(true);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
    await chooseNotice('keep');
    expect(shown(field)).toBe('Words B');
    expect(await server(field)).toBe('Words B');
    expect(hasNoteQuestion()).toBe(false);
    expect(await unsent()).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  const takeLabel = /^(dataSync\.useStoredVersion|dataSync\.acceptRemote|freshness\.conflictTakeTheirs)$/;
  const confirmLabel = /^(common\.discardText|dataSync\.confirmStoredField|dataSync\.confirmStoredFields)\.confirm$/;
  async function takeAfterConfirmation(beforeConfirm: () => Promise<void>) {
    const inline = document.querySelector<HTMLElement>('[data-note-workspace]');
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: takeLabel }).filter(button => inline?.contains(button))[0] ?? screen.getAllByRole('button', { name: takeLabel })[0]); });
    const confirm = screen.getByRole('button', { name: confirmLabel });
    await beforeConfirm();
    await act(async () => { fireEvent.click(confirm); });
    await finish();
  }

  it('takes the saved words only after a confirmation, and asks nothing more', async () => {
    await reachComparison(field);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
    await takeAfterConfirmation(async () => {
      // Nothing is replaced before the person confirms.
      expect(shown(field)).toBe('Words B');
      expect(hasNoteQuestion()).toBe(true);
    });
    expect(shown(field)).toBe('Words P');
    expect(await server(field)).toBe('Words P');
    expect(hasNoteQuestion()).toBe(false);
    expect(await unsent()).toMatchObject({ questions: [], panel: 0 });
  });

  it('never replaces them with words nobody saw: the other device saves again between «Take saved» and its confirmation', async () => {
    await reachComparison(field);
    await takeAfterConfirmation(async () => { await otherDeviceSaves(field, 'Words Q'); });
    expect(await server(field)).toBe('Words Q');
    if (hasNoteQuestion()) expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words Q'] });
    else expect(shown(field)).toBe('Words Q');
  });

  it('takes the saved words without losing a later own edit of a field that was not compared', async () => {
    const neighbour: FieldName = field === 'title' ? 'text' : 'title';
    await reachComparison(field);
    type(neighbour, 'Neighbour words');
    await settle(100);
    await chooseNotice('take');
    expect(shown(field)).toBe('Words P');
    expect(shown(neighbour)).toBe('Neighbour words');
    expect(await server(field)).toBe('Words P');
    expect(await server(neighbour)).toBe('Neighbour words');
    expect(hasNoteQuestion()).toBe(false);
  });

  it('lets a later save of the phone stand over words typed and then typed back (Opening, A, Opening)', async () => {
    await start(opening.text);
    stand.laptop.goOffline();
    type(field, 'Words A');
    await settle(1600);
    type(field, opening[field]);
    await settle(1600);
    await otherDeviceSaves(field, 'Words P');
    await stand.laptop.goOnline();
    await settle(1600);
    await finish();
    // The phone saved last, and here nothing of the person's own is left to set against it.
    if (hasNoteQuestion()) expect(comparison()).toEqual({ mine: [opening[field]], saved: ['Words P'] });
    else {
      expect(shown(field)).toBe('Words P');
      expect(await unsent()).toEqual({ questions: [], recoverable: 0, panel: 0 });
    }
    expect(await server(field)).toBe('Words P');
  });

  it('keeps the amended neighbouring text without a second comparison when only this field changed on the phone', async () => {
    const neighbour: FieldName = field === 'title' ? 'text' : 'title';
    await start(opening.text);
    stand.laptop.goOffline();
    type(field, 'Words A');
    type(neighbour, 'Before the question');
    await settle(2200);
    await otherDeviceSaves(field, 'Words P');
    await stand.laptop.goOnline();
    await finish();
    type(neighbour, 'After the question');
    await settle(350);
    await chooseNotice('take');
    expect(await server(field)).toBe('Words P');
    expect(await server(neighbour)).toBe('After the question');
    expect(await unsent()).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('keeps B typed while the comparison is already on the screen', async () => {
    await reachComparison(field);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
    type(field, 'Words C');
    await settle(100);
    const compared = comparison();
    await chooseNotice('keep');
    expect(compared.mine).toEqual(['Words C']);
    expect(shown(field)).toBe('Words C');
    expect(await server(field)).toBe('Words C');
    expect(hasNoteQuestion()).toBe(false);
    expect(await unsent()).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('keeps the neighbouring field the person changed while the comparison was on the screen', async () => {
    const neighbour: FieldName = field === 'title' ? 'text' : 'title';
    await reachComparison(field);
    type(neighbour, 'Neighbour words');
    await settle(100);
    await chooseNotice('keep');
    expect(shown(field)).toBe('Words B');
    expect(shown(neighbour)).toBe('Neighbour words');
    expect(await server(field)).toBe('Words B');
    expect(await server(neighbour)).toBe('Neighbour words');
    expect(hasNoteQuestion()).toBe(false);
    expect(await unsent()).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('compares with the newer saved words when another device saves again while the question is open', async () => {
    await reachComparison(field);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
    await otherDeviceSaves(field, 'Words Q');
    await settle(100);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words Q'] });
    await chooseNotice('keep');
    expect(shown(field)).toBe('Words B');
    expect(await server(field)).toBe('Words B');
    expect(hasNoteQuestion()).toBe(false);
  });

  it('leaves my words in place whatever is answered once the other device saved the very same ones', async () => {
    await reachComparison(field);
    await otherDeviceSaves(field, 'Words B');
    await finish();
    // The own Save is still in the queue. Only its answer closes the question, so it may stand with nothing to choose between.
    if (hasNoteQuestion()) await chooseNotice('keep');
    expect(hasNoteQuestion()).toBe(false);
    expect(shown(field)).toBe('Words B');
    expect(await server(field)).toBe('Words B');
    expect(await unsent()).toEqual({ questions: [], recoverable: 0, panel: 0 });
  });

  it('keeps asking, now showing the opening words, when the other device returned to them', async () => {
    await reachComparison(field);
    await otherDeviceSaves(field, opening[field]);
    await settle(100);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: [opening[field]] });
    expect(await server(field)).toBe(opening[field]);
    await chooseNotice('keep');
    expect(shown(field)).toBe('Words B');
    expect(await server(field)).toBe('Words B');
    expect(hasNoteQuestion()).toBe(false);
  });

  it('never erases words another device saved after the comparison appeared', async () => {
    await reachComparison(field);
    expect(comparison()).toEqual({ mine: ['Words B'], saved: ['Words P'] });
    await otherDeviceSaves(field, 'Words Q');
    await settle(100);
    const atClick = comparison();
    await chooseNotice('keep');
    await finish();
    // The button may keep B over Q only when Q was on the screen when it was pressed.
    if (!atClick.saved.includes('Words Q')) expect(await server(field)).toBe('Words Q');
  });
});
