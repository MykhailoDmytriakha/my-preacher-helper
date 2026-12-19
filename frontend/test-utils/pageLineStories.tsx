import { act, fireEvent, screen } from '@testing-library/react';

import { actionClock } from '@/data-engine/actionClock.client';
import { createIndexedDbCommitStore } from '@/data-engine/commits.client';
import { editorIdentity } from '@/data-engine/editorIdentity';

import { writeEdit, type Field } from './newDocumentFields';
import type { PageStand } from './keepMineWorldPage';
import type { CommitRequest } from '@/data-engine/commits';

/**
 * ONE PERSON, ONE DOCUMENT, TWO WAYS TO EDIT IT: what is typed on the page and what a window (a form) saves wait in one queue.
 * Offline the person edits in both, the other device changes one of the fields, the network returns. The measure is the screen:
 *  1. an open question shows both texts, his latest words and the stored ones, whatever else was accepted meanwhile;
 *  2. both buttons work;
 *  3. his other fields reach the server and nothing false is said about them;
 *  4. his words never leave the screen while they are only in a waiting Save;
 *  7. nothing the other device wrote is gone, in a field he was never asked about, before the question or while it is open.
 */
export interface Place {
  field: Field;
  /** The whole gesture: type, and what saves it here (a pause, leaving the field, a Save button). */
  edit(words: string): Promise<void>;
  shown(): string;
}
export interface OpenPage { stand: PageStand; page: Place; window: Place; /** A field nobody edits on this device. */ other: Field;
  /** What he does after loading the page again to see both places. */
  look?(): Promise<void>;
  /** A page can show a question as one line with a button that opens the window where it is compared and answered. */
  review?(): Promise<void> }
export type Order = 'page' | 'page, window' | 'window, page' | 'page, window, page' | 'window, page, window';
export interface Story {
  order: Order; phone: 'the page field' | 'the window field' | 'neither' | 'both';
  /** Known times, with the other device before or after his last edit. Unknown: this device had no clock. */
  clock: 'unknown' | 'the phone is last' | 'he is last';
  choice: 'keep' | 'take'; reload: 'no' | 'before the network' | 'while asked';
}
export const orders: Order[] = ['page, window', 'window, page', 'page, window, page', 'window, page, window'];
export const pageStories: Story[] = orders.flatMap(order => (['the page field', 'the window field', 'neither', 'both'] as const).flatMap(phone => [
  ...(['keep', 'take'] as const).flatMap(choice => (['no', 'before the network', 'while asked'] as const).map(reload => ({ order, phone, clock: 'unknown' as const, choice, reload }))),
  ...(['the phone is last', 'he is last'] as const).flatMap(clock => (['no', 'before the network'] as const).map(reload => ({ order, phone, clock, choice: 'keep' as const, reload }))),
]).filter(story => story.phone !== 'neither' || (story.choice === 'keep' && story.reload !== 'while asked' && story.clock !== 'he is last')));
/** Every answer, reload and clock at least once for every order and field. `PAGE_STORIES=all` plays every combination. */
const oftenEnough = ({ phone, clock, choice, reload }: Story) => phone === 'neither' ? reload === 'before the network'
  : clock === 'unknown' ? reload === (choice === 'take' ? 'no' : 'while asked') || (choice === 'keep' && phone !== 'both' && reload === 'before the network')
    : reload === (clock === 'he is last' ? 'before the network' : 'no');
export const storyName = ({ order, phone, clock, choice, reload }: Story) => `${order} | the phone changes ${phone} | clock: ${clock} | ${choice} | reload: ${reload}`;

const KEEP = /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/;
const TAKE = /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/;
/** A question of several fields is answered field by field, and one button applies it. */
const choices = (kind: 'your' | 'stored') => screen.queryAllByRole('radio').map(radio => radio.closest('label')!)
  .filter(label => label?.textContent?.startsWith(`dataSync.${kind}Version`));
const side = (kind: 'your' | 'stored') => [...screen.queryAllByLabelText(new RegExp(`^dataSync\\.${kind}(Field)?Version$`)), ...choices(kind)]
  .map(element => (element.textContent ?? '').replace(/^dataSync\.\w+Version/, ''));
const buttons = (name: RegExp) => screen.queryAllByRole('button', { name }).filter(button => !(button as HTMLButtonElement).disabled);
const said = () => [...screen.queryAllByRole('alert'), ...screen.queryAllByRole('status')].map(element => element.textContent ?? '').join(' ');
export const screenNow = () => ({ mine: side('your'), stored: side('stored'), keep: buttons(KEEP).length, take: buttons(TAKE).length,
  conflict: /dataSync\.phase\.conflict/.test(said()), refused: /dataSync\.failure\./.exec(said())?.input.match(/dataSync\.failure\.\w+/)?.[0] });
const asked = () => { const now = screenNow(); return now.keep > 0 || now.mine.length > 0 || now.conflict; };

async function finishPage(stand: PageStand) { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); }
async function press(stand: PageStand, choice: 'keep' | 'take', finish: () => Promise<void>) {
  const labels = choices(choice === 'keep' ? 'your' : 'stored');
  for (const label of labels) await act(async () => { fireEvent.click(label.querySelector('input')!); });
  const [button] = buttons(labels.length ? /^dataSync\.applyReviewedVersions$/ : choice === 'keep' ? KEEP : TAKE);
  if (!button) return false;
  await act(async () => { fireEvent.click(button); });
  const confirm = screen.queryByRole('button', { name: /^(common\.discardText|dataSync\.confirmStoredField|dataSync\.confirmStoredFields)\.confirm$/ });
  if (confirm) await act(async () => { fireEvent.click(confirm); });
  await finish();
  return true;
}

/** Plays one story on a real page and returns the promises it broke; nothing broken is an empty list. */
export async function playOnPage(open: () => Promise<OpenPage>, story: Story, log?: (line: string) => void): Promise<string[]> {
  const opened = await open(), { stand, other } = opened;
  const places = { page: opened.page, window: opened.window }, { world, laptop, phone, resource } = stand;
  const broken: string[] = [];
  const finish = async () => { await finishPage(stand); await opened.review?.(); };
  // The page asks the clock of the browser, the engine the one of its transport: on this device they are one.
  const setClock = () => {
    jest.spyOn(actionClock, 'capture').mockImplementation(owner => laptop.clock.capture(owner));
    if (story.clock === 'unknown') jest.spyOn(laptop.clock, 'capture').mockReturnValue(undefined);
  };
  const number = { page: 0, window: 0 };
  const words = (place: Place, index: number) => String(place.field.read(place.field.at(index)(opened.stand.opening)));
  const phoneNumber = 8, touched = story.phone === 'the page field' ? ['page'] as const : story.phone === 'the window field' ? ['window'] as const
    : story.phone === 'both' ? ['page', 'window'] as const : [];
  let beside = 0;
  const phoneEdits = async (of = [...touched.map(id => places[id].field), other]) => {
    beside += 1;
    for (const field of of) {
      if (!phone.clock.capture('owner')) await phone.openList(resource.collection);
      const page = phone.editors.get(`${resource.collection}/${resource.id}`) ?? await phone.open(resource);
      const editor = field.slot ? await phone.run(() => phone.engine.openEditor(resource, editorIdentity('phone', resource, field.slot!, world.id('editor')))) : page;
      await stand.settle();
      if (story.clock !== 'unknown' && !phone.clock.capture('owner')) broken.push('X the phone has no clock');
      await phone.run(() => writeEdit(phone, editor, field, field === other ? phoneNumber + beside - 1 : phoneNumber));
      await stand.settle(1500);
    }
  };
  laptop.goOffline();
  setClock();
  const steps = story.order.split(', ') as ('page' | 'window')[];
  if (story.clock !== 'unknown' && !laptop.clock.capture('owner')) broken.push('X this device has no clock');
  for (const [index, id] of steps.entries()) {
    if (story.clock === 'he is last' && index === steps.length - 1) await phoneEdits();
    number[id] += 1;
    await places[id].edit(words(places[id], number[id]));
  }
  if (story.clock !== 'he is last') await phoneEdits();
  const reload = async () => { await stand.reload(); setClock(); await opened.look?.(); await finish(); };
  if (story.reload === 'before the network') await reload();

  const used = (['page', 'window'] as const).filter(id => number[id]);
  const mine = (id: 'page' | 'window') => words(places[id], number[id]), theirs = (id: 'page' | 'window') => words(places[id], phoneNumber);
  const contested = used.filter(id => (touched as readonly string[]).includes(id));
  // «He is last» speaks about the field he edited last; the phone's change of the other one is the later action there.
  const phoneWins = (id: 'page' | 'window') => story.clock === 'the phone is last' || id !== steps[steps.length - 1];
  const open_ = contested.filter(id => story.clock === 'unknown' || places[id].field.ownRule === 'asks');
  const before = (id: 'page' | 'window') => !contested.includes(id) || open_.includes(id) || !phoneWins(id) ? mine(id) : theirs(id);
  const onScreen = (when: string) => used.forEach(id => { if (places[id].shown() !== before(id)) broken.push(`4 ${when} the ${id} shows «${places[id].shown()}», not «${before(id)}»`); });
  if (story.reload === 'before the network') used.forEach(id => { if (places[id].shown() !== mine(id)) broken.push(`4 after the reload the ${id} shows «${places[id].shown()}», not «${mine(id)}»`); });

  await act(async () => { await laptop.goOnline(); });
  await finish();
  const server = async () => (await world.snapshot(resource)).value!;
  const look = async (when: string) => { const value = await server(); log?.(`${when}: ${JSON.stringify(screenNow())} screen=${used.map(id => places[id].shown())} server=${used.map(id => String(places[id].field.read(value)))}`); };
  await look('network');
  if (!open_.length && asked()) broken.push(`0 asks although the order is known: ${JSON.stringify(screenNow())}`);
  const question = (when: string) => {
    const now = screenNow();
    if (!now.mine.length || !now.stored.length) { broken.push(`1 ${when} no comparison`); return; }
    if (!open_.some(id => now.mine.some(text => text.includes(mine(id))) && now.stored.some(text => text.includes(theirs(id))))) {
      broken.push(`1 ${when} compares ${JSON.stringify([now.mine, now.stored])}`);
    }
  };
  if (open_.length) { question('at the question'); onScreen('at the question'); }
  if (story.reload === 'while asked') {
    const first = JSON.stringify(screenNow());
    await reload();
    await look('reload');
    if (open_.length) { question('after the reload'); onScreen('after the reload'); }
    if (JSON.stringify(screenNow()) !== first) broken.push('1 the reload changed the question');
  }
  const waits = open_.length ? used.filter(id => !open_.includes(id)) : [];
  if (waits.length) { const value = await server(); for (const id of waits) if (String(places[id].field.read(value)) !== before(id)) log?.(`WAITS ${id}`); }
  // The phone goes on with its own field while he is being asked.
  if (asked()) { await phoneEdits([other]); await finish(); }
  for (let step = 0; step < 4 && asked(); step += 1) {
    // Two questions one after another can look the same. The answer to the first one has reached the server between them.
    const state = () => JSON.stringify([{ ...screenNow(), refused: undefined }, used.map(id => places[id].field.read(current)), used.map(id => places[id].shown())]);
    let current = await server();
    const was = state();
    const pressed = await press(stand, story.choice, finish);
    await look(`answer ${step + 1}`);
    current = await server();
    if (!pressed || screenNow().refused || state() === was) {
      broken.push(`2 ${story.choice}: ${pressed ? screenNow().refused ?? 'nothing changes' : 'no button'}`);
      break;
    }
  }
  const value = await server(), shown = used.map(id => places[id].shown());
  const end = (id: 'page' | 'window') => open_.includes(id) ? story.choice === 'keep' ? mine(id) : theirs(id) : before(id);
  for (const [index, id] of used.entries()) {
    const stored = String(places[id].field.read(value));
    if (stored !== end(id)) broken.push(`${open_.includes(id) ? 5 : 3} the server has «${stored}» in the ${id} field, not «${end(id)}»`);
    if (shown[index] !== end(id)) broken.push(`5 the ${id} ends with «${shown[index]}» on the screen, not «${end(id)}»`);
  }
  const queue: CommitRequest[] = await laptop.run(() => createIndexedDbCommitStore().list('owner'));
  const besideWords = String(other.read(other.at(phoneNumber + beside - 1)(value)));
  if (String(other.read(value)) !== besideWords) broken.push(`7 the other device's «${besideWords}» is «${String(other.read(value))}» on the server`);
  const left = [...queue.filter(({ state }) => !['acknowledged', 'cancelled'].includes(state)).map(({ state }) => `a Save (${state})`), ...(await laptop.run(() => laptop.engine.listRecoverable())).map(() => 'a kept copy'), ...(await world.questions()).map(item => item.kind)];
  if (left.length) broken.push(`6 left: ${[...new Set(left.map(item => item.replace(/\d+/g, 'n')))].join(', ')}`);
  await look('end');
  if (log) for (const { record } of await laptop.run(() => laptop.engine.listRecoverable())) {
    const { confirmed, draft, pending, conflicts, remoteCandidate } = record.checkpoint;
    log(`COPY ${record.editorId.slice(0, 90)} confirmed r${confirmed.metadata?.revision} ${used.map(id => confirmed.value && String(places[id].field.read(confirmed.value)))} draft ${used.map(id => draft && String(places[id].field.read(draft)))} remote r${remoteCandidate?.metadata?.revision} pending ${Object.keys(pending)} conflicts ${conflicts.map(item => item.path.join('.'))}`);
  }
  return broken;
}

/** Plays the stories on a page. `enough` is what an ordinary run plays of them. `LOOK=1` prints what the screen and the server hold after every step, `ONLY=<words>` picks stories by name. */
export function playStories(open: () => Promise<OpenPage>, except: (story: Story) => boolean = () => false, enough = oftenEnough) {
  const { ONLY, LOOK, PAGE_STORIES } = process.env;
  const chosen = pageStories.filter(story => !except(story) && (ONLY ? storyName(story).includes(ONLY) : PAGE_STORIES === 'all' || enough(story)));
  it.each(chosen.map(story => [storyName(story), story] as const))('%s', async (_name, story) => {
    expect(await playOnPage(open, story, LOOK ? line => process.stdout.write(`LOOK ${line}\n`) : undefined)).toEqual([]);
  }, 60_000);
}
