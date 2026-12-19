/** @jest-environment node */
import { DeviceWorld, noteRef, noteValue, type WorldDevice } from '@test-utils/deviceWorld';
import { DeviceStorage } from '@test-utils/deviceWorld/storage';

import { visibleWaiting, waitingDocuments } from '@/components/EngineConflictBanner';

/**
 * a page killed with a note's question open: a note's question is open, the browser is killed, the page opens again.
 * The banner of the workspace is read through the calls `EngineConflictBanner` makes (`readWorkspaceRecovery`, `waitingDocuments`, `routes`).
 */
let world: DeviceWorld;
afterEach(() => world?.dispose());

let lastListed: ReturnType<typeof waitingDocuments> = [];
/** What the workspace banner shows on `pathname`: the calls of `EngineConflicts.readWaiting` and `visibleWaiting`. */
async function banner(device: WorldDevice, pathname = '/dashboard') {
  return device.run(async () => {
    const view = await device.engine.readWorkspaceRecovery();
    const documents = waitingDocuments(view.records, view.journal, field => field, (_scope, _field, value) => value, null);
    const routes = await view.routes(documents.filter(entry => entry.screen).map(entry => entry.resource));
    let index = 0;
    const listed = documents.flatMap(entry => {
      if (!entry.screen) return [entry];
      const route = routes[index++];
      return route.formWork ? [] : [{ ...entry, decidable: route.decidable }];
    });
    const shown = visibleWaiting(listed, pathname, device.engine.getOpenAnswerScopes(), '');
    lastListed = listed;
    return { listed: listed.map(entry => `${entry.resource.id} ${entry.kind}`), shown: shown ? `${shown.resource.id} ${shown.kind}` : null };
  });
}
const NOTE_SCREEN = '/studies/' + noteRef.id;

/** The laptop is offline with three Saves (text; title and text; text); the phone changes the title; the laptop comes back: a question. */
async function questionOpen(field: 'title' | 'content' = 'title') {
  world = new DeviceWorld({ locks: true });
  await world.seed(noteRef, noteValue());
  const laptop = await world.device('laptop'), phone = await world.device('phone');
  const editor = await laptop.open(noteRef);
  await phone.open(noteRef);
  // The laptop's clock is not known to the server: its actions carry no time.
  jest.spyOn(laptop.clock, 'capture').mockReturnValue(undefined);
  laptop.goOffline();
  await laptop.update(noteRef, value => ({ ...value, content: 'Laptop words one' }), { autosave: false }); await laptop.save(noteRef);
  await world.advance(1000);
  await laptop.update(noteRef, value => ({ ...value, title: 'Laptop title', content: 'Laptop words two' }), { autosave: false }); await laptop.save(noteRef);
  await world.advance(1000);
  await laptop.update(noteRef, value => ({ ...value, content: 'Laptop words three' }), { autosave: false }); await laptop.save(noteRef);
  await world.advance(1000);
  await phone.update(noteRef, value => ({ ...value, [field]: field === 'title' ? 'Phone title' : 'Phone words' }), { autosave: false }); await phone.save(noteRef);
  await world.advance(30_000);
  return { laptop, phone, editor };
}


type Answer = 'keep' | 'take';
const answerOn = (device: WorldDevice, answer: Answer) => {
  const editor = device.editors.get('studyNotes/note-x')!;
  const shown = editor.getState().checkpoint;
  return device.run(() => answer === 'keep' ? editor.keepLocal(undefined, shown) : editor.acceptRemote(undefined, shown));
};
const nothingWaits = { listed: [], shown: null };

describe.each([['keep', 'title'], ['take', 'title'], ['keep', 'content'], ['take', 'content']] as const)('answer %s, the two sides changed the %s', (answer, field) => {
  it('is asked once after the restart, and the answer on the note closes it for good (killed page)', async () => {
    const { laptop } = await questionOpen(field);
    await laptop.goOnline();
    expect(await banner(laptop, NOTE_SCREEN)).toEqual(nothingWaits);
    const after = await laptop.kill();
    expect((await banner(after)).shown).toBe('note-x conflict');
    await after.open(noteRef);
    expect(after.shown(noteRef).status.phase).toBe('conflict');
    await answerOn(after, answer);
    await world.settle();
    for (const pathname of [NOTE_SCREEN, '/dashboard']) expect(await banner(after, pathname)).toEqual(nothingWaits);
    await world.advance(60_000);
    expect(await banner(after)).toEqual(nothingWaits);
    expect(await banner(await after.kill())).toEqual(nothingWaits);
  });

  it('ends the same way when the page was closed in the ordinary way', async () => {
    const { laptop } = await questionOpen(field);
    await laptop.goOnline();
    await laptop.leave(noteRef);
    await laptop.reload();
    expect((await banner(laptop)).shown).toBe('note-x conflict');
    await laptop.open(noteRef);
    await answerOn(laptop, answer);
    await world.settle();
    expect(await banner(laptop)).toEqual(nothingWaits);
  });
});

it('asks again after the restart when the page was killed with three Saves still waiting offline, and one answer closes it', async () => {
  const { laptop } = await questionOpen('title');
  const after = await laptop.kill();
  await after.goOnline();
  expect((await banner(after)).shown).toBe('note-x conflict');
  await after.open(noteRef);
  await answerOn(after, 'keep');
  await world.settle();
  expect(await banner(after)).toEqual(nothingWaits);
});

it.each(['keep', 'take'] as const)('shows the words typed while the question was open again after the restart, and they are the ones saved: «%s»', async answer => {
  const { laptop } = await questionOpen('title');
  await laptop.goOnline();
  await laptop.update(noteRef, value => ({ ...value, content: 'Typed while asked' }), { autosave: false });
  const after = await laptop.kill();
  await after.open(noteRef);
  expect(after.shown(noteRef).draft?.content).toBe('Typed while asked');
  await answerOn(after, answer);
  await world.settle();
  expect(await banner(after)).toEqual(nothingWaits);
  expect(after.shown(noteRef).draft?.content).toBe('Typed while asked');
  // The earlier wording of his own is not offered back to him.
  expect(await after.run(() => after.engine.listRecoverable())).toEqual([]);
  await after.save(noteRef);
  await world.settle();
  expect((await world.snapshot(noteRef)).value).toMatchObject({ title: answer === 'keep' ? 'Laptop title' : 'Phone title', content: 'Typed while asked' });
});

it('keeps the words of the question when the page is killed after its answer reached the storage and before the screen heard it', async () => {
  const { laptop } = await questionOpen('title');
  await laptop.goOnline();
  const first = await laptop.kill();
  const editor = await first.open(noteRef);
  const shown = editor.getState().checkpoint;
  let next: Promise<WorldDevice> | undefined;
  let armed = true;
  first.storage.onCommit = () => { if (armed) { armed = false; next = first.kill(); } };
  void first.run(() => editor.keepLocal(undefined, shown)).catch(() => undefined);
  await new Promise(resolve => setTimeout(resolve, 0));
  await world.settle();
  const second = await next!;
  await world.advance(60_000);
  expect(await banner(second)).toEqual(nothingWaits);
  // No words are gone: the server has them, or a copy of them waits to be named.
  const copies = await second.run(() => second.engine.listRecoverable());
  const server = JSON.stringify((await world.snapshot(noteRef)).value);
  expect(server.includes('Laptop words three') || copies.some(copy => JSON.stringify(copy.record.checkpoint.draft).includes('Laptop words three'))).toBe(true);
});

it('survives two kills in a row with one question, and one answer', async () => {
  const { laptop } = await questionOpen('title');
  await laptop.goOnline();
  const second = await (await laptop.kill()).kill();
  expect((await banner(second)).listed).toEqual(['note-x conflict']);
  await second.open(noteRef);
  await answerOn(second, 'take');
  await world.settle();
  expect(await banner(second)).toEqual(nothingWaits);
});

it('lets the banner itself take the stored version after the restart', async () => {
  const { laptop } = await questionOpen('title');
  await laptop.goOnline();
  const after = await laptop.kill();
  await banner(after);
  const [entry] = lastListed;
  await after.run(() => after.engine.takeStoredVersion(entry.resource, entry.operationIds));
  await world.settle();
  expect(await banner(after)).toEqual(nothingWaits);
  expect((await world.snapshot(noteRef)).value?.title).toBe('Phone title');
});

it('opens a page on a dump of the storage of a killed page, and reads the same question there', async () => {
  const { laptop } = await questionOpen('title');
  await laptop.goOnline();
  const dump = JSON.parse(JSON.stringify(laptop.storage.toDump())) as ReturnType<typeof laptop.storage.toDump>;
  laptop.storage.kill();
  const fromDump = await world.device('laptop-from-dump', 0, { storage: DeviceStorage.fromDump(dump) });
  expect((await banner(fromDump)).shown).toBe('note-x conflict');
});

// BUG-20261218-note-question-restart-with-second-tab. Both tabs see the same pending Saves.
// Only the tab answering the question wrote them. Each tab may have typed its own words since.
async function questionInTwoTabs(editOther: boolean) {
  const { laptop } = await questionOpen();
  const other = await world.device('other', 0, { storage: new DeviceStorage(laptop.storage.databases) });
  await other.open(noteRef);
  other.goOffline();
  if (editOther) await other.update(noteRef, value => ({ ...value, content: 'Other draft' }), { autosave: false });
  await laptop.goOnline();
  await laptop.update(noteRef, value => ({ ...value, content: 'Latest words' }), { autosave: false });
  await world.settle();
  expect(laptop.shown(noteRef).status.phase).toBe('conflict');
  return { laptop, other };
}

it.each((['keep', 'take'] as const).flatMap(answer => [true, false].flatMap(edited => [1, 2].map(restarts => ({ answer, edited, restarts })))))(
  'resumes the tab that wrote the Saves before «$answer» with another tab open (its own draft: $edited, restarts: $restarts)', async ({ answer, edited, restarts }) => {
    const { laptop, other } = await questionInTwoTabs(edited);
    let page = laptop;
    for (let turn = 0; turn < restarts; turn++) {
      page = await page.kill();
      await page.open(noteRef);
      expect(page.shown(noteRef).draft?.content).toBe('Latest words');
    }
    await answerOn(page, answer);
    await world.settle();
    if (page.shown(noteRef).status.canSave) await page.save(noteRef);
    await world.advance(5000);
    expect((await world.snapshot(noteRef)).value).toMatchObject({
      title: answer === 'keep' ? 'Laptop title' : 'Phone title', content: 'Latest words',
    });
    if (edited) {
      expect(other.shown(noteRef).draft?.content).toBe('Other draft');
      const reopened = await other.kill();
      const copies = await reopened.run(() => reopened.engine.listRecoverable(noteRef));
      await reopened.open(noteRef);
      expect([reopened.shown(noteRef).draft?.content, ...copies.map(({ record }) => record.checkpoint.draft?.content)]).toContain('Other draft');
    }
  });

// BUG-20261218-two-notices-for-one-question. The other tab keeps a copy of its own, and nobody has left that screen.
it.each([false, true])('asks once on the note while another tab has it open too, and still reminds elsewhere (own draft there: %s)', async edited => {
  const { laptop } = await questionInTwoTabs(edited);
  const page = await laptop.kill();
  await page.open(noteRef);
  expect(page.shown(noteRef).status.phase).toBe('conflict');
  expect((await banner(page, NOTE_SCREEN)).shown).toBeNull();
  expect((await banner(page)).shown).toBe('note-x conflict');
});

it('shows the words of a closed tab on the note, beside the question of the page', async () => {
  const { laptop, other } = await questionInTwoTabs(true);
  await other.leave(noteRef, true);
  await other.kill();
  expect((await banner(laptop, NOTE_SCREEN)).shown).toBe('note-x conflict');
});

it.each([false, true])('does not choose between two closed tabs with their own words (resumed before: %s)', async restarted => {
  const { laptop, other } = await questionInTwoTabs(true);
  const writer = restarted ? await laptop.kill() : laptop;
  if (restarted) await writer.open(noteRef);
  await other.kill();
  const page = await writer.kill();
  await page.open(noteRef);
  const copies = await page.run(() => page.engine.listRecoverable(noteRef));
  expect(copies.map(({ record }) => record.checkpoint.draft?.content)).toEqual(expect.arrayContaining(['Latest words', 'Other draft']));
});
