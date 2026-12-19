/** @jest-environment node */
import { DeviceWorld, noteRef, noteValue, type WorldDevice } from '@test-utils/deviceWorld';
import { DeviceStorage } from '@test-utils/deviceWorld/storage';

/**
 * ONE QUESTION, TWO TABS OF ONE BROWSER. The note is open in both; the person answers in the first and comes back to the second. Tabs tell each
 * other nothing: the second learns of the answer from the queue they share, which it reads again when it is shown or its window is touched.
 */
let world: DeviceWorld;
afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });

const editorOf = (tab: WorldDevice) => tab.editors.get(`${noteRef.collection}/${noteRef.id}`)!;
const cases = (['shown again', 'touched while in sight'] as const).flatMap(back =>
  (['keep', 'take'] as const).flatMap(answer => [false, true].map(typed => ({ back, answer, typed }))));

/** The laptop's Save waits for an answer about the title, in two tabs. */
async function askedInTwoTabs() {
  world = new DeviceWorld({ locks: true });
  await world.seed(noteRef, noteValue());
  const first = await world.device('laptop'), phone = await world.device('phone');
  await first.open(noteRef); await phone.open(noteRef);
  jest.spyOn(first.clock, 'capture').mockReturnValue(undefined);
  first.goOffline();
  await first.update(noteRef, value => ({ ...value, title: 'Laptop title', content: 'Laptop words' }), { autosave: false });
  await first.save(noteRef);
  await phone.update(noteRef, value => ({ ...value, title: 'Phone title' }), { autosave: false });
  await phone.save(noteRef);
  await world.advance(30_000);
  await first.goOnline();
  await world.settle();
  const second = await world.device('second tab', 0, { storage: new DeviceStorage(first.storage.databases) });
  await second.open(noteRef);
  await world.settle();
  expect(second.shown(noteRef).status.phase).toBe('conflict');
  return { first, phone, second };
}

it.each(cases)('a tab $back asks no more after «$answer» in the other one (own words typed here: $typed)', async ({ back, answer, typed }) => {
  const { first, second } = await askedInTwoTabs();
  if (typed) await second.update(noteRef, value => ({ ...value, content: 'Typed in the second tab' }), { autosave: false });
  if (back === 'shown again') await second.run(() => second.engine.setVisible(false));

  const editor = editorOf(first), shown = editor.getState().checkpoint;
  await first.run(() => answer === 'keep' ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
  await world.settle();
  if (first.shown(noteRef).status.canSave) await first.save(noteRef);
  await world.settle(); await world.advance(20_000);

  await second.run(() => second.engine.setVisible(true));
  await world.settle(); await world.advance(5000);
  const title = answer === 'keep' ? 'Laptop title' : 'Phone title', { checkpoint } = editorOf(second).getState();
  expect(checkpoint.conflicts).toEqual([]);
  expect(checkpoint.pending).toEqual({});
  expect(checkpoint.draft?.content).toBe(typed ? 'Typed in the second tab' : 'Laptop words');
  if (second.shown(noteRef).status.canSave) await second.save(noteRef);
  await world.settle();
  expect((await world.snapshot(noteRef)).value).toMatchObject({ title, content: typed ? 'Typed in the second tab' : 'Laptop words' });
  expect(await world.questions()).toEqual([]);
}, 30_000);

// BUG-20261218-answer-offline-in-other-tab-asks-about-own-words: without a network what the answer saved still waits in the queue the tabs share, and the
// words typed in the second tab were compared with the copy saved before them.
describe('without a network', () => {
  const typed = 'Typed in the second tab', inFirst = 'Typed in the first tab';
  const stories = (['keep', 'take'] as const).flatMap(answer => (['title', 'content'] as const).flatMap(field => (['before', 'after'] as const).map(when => ({ answer, field, when }))));
  const write = (tab: WorldDevice, field: 'title' | 'content', words: string) => tab.update(noteRef, value => ({ ...value, [field]: words }), { autosave: false });

  async function answered({ answer, field, when }: typeof stories[number], alsoInFirst?: 'title' | 'content') {
    const { first, second } = await askedInTwoTabs();
    first.goOffline(); second.goOffline();
    if (when === 'before') await write(second, field, typed);
    await second.run(() => second.engine.setVisible(false));
    const editor = editorOf(first), shown = editor.getState().checkpoint;
    await first.run(() => answer === 'keep' ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
    await world.settle();
    if (first.shown(noteRef).status.canSave) await first.save(noteRef);
    if (alsoInFirst) { await write(first, alsoInFirst, inFirst); await first.save(noteRef); }
    await world.settle(); await world.advance(20_000);
    await second.run(() => second.engine.setVisible(true));
    await world.settle(); await world.advance(5000);
    if (when === 'after') await write(second, field, typed);
    await first.goOnline(); await world.settle();
    await second.goOnline(); await world.settle(); await world.advance(20_000);
    if (second.shown(noteRef).status.canSave) await second.save(noteRef);
    await world.settle();
    return { stored: (await world.snapshot(noteRef)).value, questions: await world.questions(), decided: { title: answer === 'keep' ? 'Laptop title' : 'Phone title', content: 'Laptop words' } };
  }

  it.each(stories)('the $field typed $when coming back to the tab is saved beside the answer «$answer», and nothing is asked', async story => {
    const { stored, questions, decided } = await answered(story);
    expect(stored).toMatchObject({ ...decided, [story.field]: typed });
    expect(questions).toEqual([]);
  }, 30_000);

  it.each(stories)('the $field typed $when goes on from the other field saved in the first tab after the answer «$answer»', async story => {
    const other = story.field === 'title' ? 'content' : 'title', { stored, questions, decided } = await answered(story, other);
    expect(stored).toMatchObject({ ...decided, [story.field]: typed, [other]: inFirst });
    expect(questions).toEqual([]);
  }, 30_000);

  it.each(stories.filter(({ when }) => when === 'before'))('different words of one $field in the two tabs are asked about after «$answer»', async story => {
    const { stored, questions } = await answered(story, story.field);
    expect(stored).toMatchObject({ [story.field]: inFirst });
    expect(questions).not.toEqual([]);
  }, 30_000);
});
