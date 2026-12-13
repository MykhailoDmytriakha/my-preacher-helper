import { act } from '@testing-library/react';
import { runHistory, killPage, reloadPage, md, stored, chooseNotice, hasNoteQuestion, hasInlineQuestion, settle, pulse } from '@test-utils/noteOrdering';

/**
 * The browser is killed with the note open and its question asked. After the restart the page asks it once, the answer on the note
 * closes it, and it stays closed: after a minute and after an ordinary reload. The same page as `noteOrdering.settledChoice`.
 */
it.each(['keep', 'take'] as const)('a question asked when the page was killed is answered once and stays answered (%s)', async choice => {
  await runHistory([{ kind: 'type', word: 'Typed' }, { kind: 'timer' }, { kind: 'arriveSame', word: 'Phone' }], 'killed-' + choice, { keepMounted: true });
  expect(hasInlineQuestion()).toBe(true);
  const typed = md();
  await killPage();
  await settle();
  expect(hasInlineQuestion()).toBe(true);
  expect(md()).toBe(typed);
  await chooseNotice(choice);
  expect(hasNoteQuestion()).toBe(false);
  expect(await stored()).toBe(md());
  await act(async () => { await pulse(60_000); });
  expect(hasNoteQuestion()).toBe(false);
  await reloadPage();
  expect(hasNoteQuestion()).toBe(false);
  expect(await stored()).toBe(md());
}, 60000);
