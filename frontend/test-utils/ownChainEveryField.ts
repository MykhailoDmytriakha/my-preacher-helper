import { DeviceWorld } from './deviceWorld';
import { everyField, fieldResource, initial, openField, seedField, writeEdit, type Field } from './newDocumentFields';

import type { ResourceRef } from '@/data-engine/types';

/**
 * BUG-20261203-own-chain-conflict-remains-outside-council-fields. ONE PERSON, ONE DEVICE, EVERY FIELD: the device loses the network and the
 * person changes one field again and again, so every edit follows the one before it and the server takes the whole queue without a question.
 * `ownChainNewDocument.test.ts` plays a document made without the network, for the row fields of `fields`. This plays an existing document
 * for every field there is, among them the four fields of a service step (mark, title, words, Scripture): the screen of a step opens its fields
 * only after the creation of the service is answered (`useServiceOrderInputDraft`, BUG-20261203-new-service-name-lost-before-creation-confirmed),
 * so the chain of a person who made the service without a network can only be made of existing-document edits.
 */
// Nine edits: a date field of the table stops being a date after the tenth value. The order and the place of a row are chains of their
// own (`ownPointMoveTwice`, `ownSubpointMoveChain`, `longThoughtPlacementQueue`); their indexes are positions in a short list.
const places = (name: string) => name.startsWith('the order of') || name.startsWith('the place of') || name === 'the group of a question';
/**
 * The default run plays one field of every way of saving, the fields that ask today and the Scripture places; OWN_CHAIN_WIDE=1 plays every
 * field with answers 1 to 4. The default run does not play: the other rows of a family (the same engine call, a different row), the answers 1,
 * 3 and 4 of the queue, and the wide table of the order fields.
 */
const wide = Boolean(process.env.OWN_CHAIN_WIDE);
const risky = new Set(['the text of a thought', 'the lock of a thought', 'the title of a point', 'the title of a template sub-point', 'the notes of a preaching date',
  'the status of a block', 'the duration of a step', 'the title of a council section', 'the title of a sermon', 'the title of a note', 'the status of a prayer',
  'the colour of a tag', 'the words of an exegetical point', 'the plan text of a point', 'the option a council accepted', 'the reminder mark of a service step',
  'the Scripture of a service step', 'the title of a service step', 'the name of an own topic', 'a Scripture reference of a note', 'the setting "language"',
  'the words of a question']);
const matching = everyField.filter(field => !places(field.name) && (wide || risky.has(field.name)) && field.name.includes(process.env.FIELD ?? ''));
const opened = (field: Field) => field.opening ?? initial[field.collection];
/** Another field of the same document that a person can change and that does not overlap the first. */
const partner = (field: Field) => everyField.find(other => other !== field && other.collection === field.collection && opened(other) === opened(field)
  && !other.beside && !other.apart && !places(other.name) && !asks[other.name] && !other.path.startsWith(field.path) && !field.path.startsWith(other.path)
  && !equalFields(other.read(other.at(1)(opened(other))), other.read(opened(other))));
function equalFields(first: unknown, second: unknown) { return JSON.stringify(first) === JSON.stringify(second); }
const EDITS = Number(process.env.EDITS ?? 9);
/** Where one device's own queue still raises a question today, with the reason; a fix makes the line fail: take it out. */
const asks: Record<string, { when: 'always' | 'typing'; because: string }> = {
  'the option a council accepted': { when: 'always', because: 'a decision of the council changes only after a look at the recorded one: BUG-20261109-council-outcome-guard-gaps-without-proof' },
  'the plan text of a point': { when: 'typing', because: 'BUG-20261213-plan-cell-typed-while-own-queue-is-delivered-asks-about-own-words: words typed after the second answer of the own queue meet the own acknowledged words as a foreign change' },
};

export function registerOwnChain(part: number, parts: number) {
  const chosen = matching.filter((_, index) => index % parts === part);
  let world: DeviceWorld;
  afterEach(() => { world?.dispose(); jest.restoreAllMocks(); });
  const ref = (field: Field): ResourceRef => fieldResource(field);
  const saved = async (field: Field) => (await world.snapshot(ref(field))).value!;

  async function openOffline(field: Field, edits: number, clock = true) {
    world = new DeviceWorld();
    await seedField(world, field);
    const mac = await world.device('mac');
    const editor = await openField(world, mac, field);
    if (!clock) jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    mac.goOffline();
    for (let index = 1; index <= edits; index += 1) { await writeEdit(mac, editor, field, index); await world.advance(1500); }
    return { mac, editor };
  }
  const expectLast = async (field: Field, index: number) => {
    expect(await world.questions()).toEqual([]);
    const value = await saved(field);
    expect(field.read(value)).toEqual(field.read(field.at(index)(value)));
  };

  it.each(chosen.map(field => ({ field, name: field.name })))('$name, nine edits delivered together: no question', async ({ field }) => {
    const { mac } = await openOffline(field, EDITS);
    await mac.goOnline();
    await world.settle();
    await mac.refresh(ref(field));
    if (asks[field.name]?.when === 'always') return expect(await world.questions()).not.toEqual([]);
    await expectLast(field, EDITS);
  });

  it.each(chosen.flatMap(field => (wide ? [1, 2, 3, 4] : [2]).map(answer => ({ field, answer, name: `${field.name}, answer ${answer}` }))))(
    '$name of the queue is on its way while the person types: no question', async ({ field, answer }) => {
      const { mac, editor } = await openOffline(field, 4);
      const send = mac.transport.send.bind(mac.transport);
      let sent = 0;
      let typed: Promise<void> | undefined;
      jest.spyOn(mac.transport, 'send').mockImplementation(async command => {
        const result = await send(command);
        sent += 1;
        if (sent === answer) { typed = writeEdit(mac, editor, field, 5); for (let turn = 0; turn < 200; turn += 1) await Promise.resolve(); }
        return result;
      });
      await mac.goOnline();
      await world.settle();
      const refused = await typed?.then(() => undefined, (error: unknown) => error);
      await world.settle();
      await mac.refresh(ref(field));
      await world.settle();
      if (asks[field.name]?.when === 'always') return; // asks or not depending on the answer: the nine-edit test above holds the question
      expect(typed).toBeDefined();
      // The person types for the first time after the second answer: the earlier answers have shown the words as the person's own.
      if (asks[field.name] && answer > 1) {
        expect(await world.questions()).not.toEqual([]);
        return;
      }
      expect(refused).toBeUndefined();
      await expectLast(field, 5);
    });


  // The chain does not begin the history of the document: another field was saved and accepted first, and the proofs of this one are older than the document.
  it.each(chosen.flatMap(field => { const other = partner(field); return other ? [{ field, other, name: `${field.name}, after ${other.name} was saved and accepted` }] : []; }))(
    '$name: no question', async ({ field, other }) => {
      world = new DeviceWorld();
      await seedField(world, field);
      const mac = await world.device('mac');
      const editor = await openField(world, mac, field), side = await openField(world, mac, other);
      await writeEdit(mac, side, other, 1);
      await world.settle();
      await world.advance(65_000);
      expect(await world.questions()).toEqual([]);
      mac.goOffline();
      for (let index = 1; index <= EDITS; index += 1) { await writeEdit(mac, editor, field, index); await world.advance(1500); }
      await mac.goOnline();
      await world.settle();
      await mac.refresh(ref(field));
      await world.settle();
      if (asks[field.name]?.when === 'always') return;
      await expectLast(field, EDITS);
      expect(other.read(await saved(field))).toEqual(other.read(other.at(1)(await saved(field))));
    });
}
