/** @jest-environment node */
import { DeviceWorld } from '@test-utils/deviceWorld';
import { fields, formRowFields, initial, listedFields, listFields, sermonFields, switchFields, typedFields, windowFields, type Field } from '@test-utils/newDocumentFields';
import { play, storyDocument, write, type Origin, type Step } from '@test-utils/twoDeviceStories';

/**
 * ONE PERSON, ONE DOCUMENT, TWO WAYS TO EDIT. A field is edited twice, and between the two edits another field is saved from a
 * form, or the same field by its other way. The person's own words are never asked about, and a known order is never a question.
 */
const all = [...fields, ...formRowFields, ...sermonFields, ...switchFields, ...listFields, ...typedFields, ...listedFields, ...windowFields]
  .filter(field => !field.ownRule && !field.fewValues);
const shape = ({ collection, opening }: Field) => JSON.stringify([collection, opening ?? null]);
const apart = (first: Field, second: Field) => first.path !== second.path && !first.path.startsWith(`${second.path}.`) && !second.path.startsWith(`${first.path}.`);
/** For every field, another one of the same document: for a page field one saved by a form, for a form field one of the page. */
const neighbours = all.flatMap(field => {
  const others = all.filter(other => shape(other) === shape(field) && apart(field, other));
  const other = others.find(item => Boolean(item.form) !== Boolean(field.form)) ?? others[0];
  return other ? [{ field, other }] : [];
});
const twoWays = formRowFields.map(form => ({ form, page: fields.find(field => field.path === form.path)! }))
  .flatMap(({ form, page }) => [{ field: page, other: form }, { field: form, other: page }]);
type Story = { name: string; steps: Step[]; winner: number };
const aroundNeighbour: Story[] = [
  { name: 'the other device edits before the last of them', winner: 2,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits another field', 2], ['mac edits', 2], ['mac is online']] },
  { name: 'the other device edits after all of them', winner: 3,
    steps: [['mac edits', 1], ['mac edits another field', 1], ['mac edits', 2], ['mac edits another field', 2], ['mac delivers', 1], ['phone edits', 3], ['mac is online']] },
  { name: 'one device alone without a time', winner: 2,
    steps: [['mac loses its clock'], ['mac edits', 1], ['mac edits another field', 1], ['mac delivers', 0], ['mac edits another field', 2], ['mac edits', 2], ['mac is online']] },
];
const betweenWays: Story[] = [
  { name: 'the other device edits before the last of them', winner: 4,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits another field', 2], ['mac edits', 4], ['mac is online']] },
  { name: 'one device alone without a time', winner: 4,
    steps: [['mac loses its clock'], ['mac edits', 1], ['mac edits another field', 2], ['mac edits', 4], ['mac is online']] },
  // The last edit puts back exactly the words of the first one. It is the latest action all the same.
  { name: 'the last of them returns to the words of the first', winner: 1,
    steps: [['mac edits', 1], ['mac edits another field', 2], ['mac edits', 1], ['mac is online']] },
  { name: 'the last of them returns to the words of the first, without a time', winner: 1,
    steps: [['mac loses its clock'], ['mac edits', 1], ['mac edits another field', 2], ['mac edits', 1], ['mac is online']] },
  { name: 'the other device edits before the last of them returns to the words of the first', winner: 1,
    steps: [['mac edits', 1], ['mac delivers', 0], ['phone edits', 3], ['mac edits another field', 2], ['mac edits', 1], ['mac is online']] },
];
const cases = (pairs: { field: Field; other: Field }[], stories: Story[], origin: Origin) =>
  pairs.flatMap(pair => stories.map(story => ({ ...pair, ...story, origin, first: pair.field.name, second: pair.other.name })));

describe.each(['known', 'created'] as const)('a document %s', origin => {
  afterEach(() => jest.restoreAllMocks());
  it.each([...cases(neighbours, aroundNeighbour, origin), ...cases(twoWays, betweenWays, origin)])('$first, with $second in between: $name', async ({ field, other, steps, winner }) => {
    const { expected, stored, shown, questions, unsent, beside } = await play(field, origin, steps, other);
    expect({ stored, shown, questions, unsent }).toEqual({ stored: expected(winner), shown: expected(winner), questions: [], unsent: [] });
    // The field in between is settled too: the screen shows what the server has.
    expect(beside!.shown).toEqual(beside!.stored);
  });
});

// The order is unknown here, so the question is right. The answer to another window must neither hide it nor answer it.
it.each([['keep', 'Words 2'], ['take', 'Words 3']] as const)('asks once about the title of one window while the Save of another one is accepted: %s', async (choice, stored) => {
  const world = new DeviceWorld();
  try {
    const [title, book] = ['the title of a series', 'the book of a series'].map(name => windowFields.find(field => field.name === name)!);
    const ref = storyDocument(title);
    await world.seed(ref, initial.series);
    const mac = await world.device('mac'), phone = await world.device('phone');
    const editor = await mac.open(ref);
    await phone.open(ref);
    mac.goOffline();
    jest.spyOn(mac.clock, 'capture').mockReturnValue(undefined);
    await write(world, mac, title, 1);
    await write(world, mac, book, 1);
    await write(world, mac, title, 2);
    await write(world, phone, title, 3);
    await mac.goOnline();
    await world.settle();
    const { checkpoint } = editor.getState();
    expect(checkpoint.conflicts).toMatchObject([{ path: ['title'], mine: { value: 'Words 2' }, theirs: { value: 'Words 3' } }]);
    await mac.run(() => choice === 'keep' ? editor.keepLocal(undefined, checkpoint) : editor.acceptRemote(undefined, checkpoint));
    if (mac.shown(ref).status.canSave) await mac.save(ref);
    await world.settle();
    expect((await world.snapshot(ref)).value).toMatchObject({ title: stored, bookOrTopic: 'Words 1' });
    expect(await world.questions()).toEqual([]);
  } finally {
    jest.restoreAllMocks();
    world.dispose();
  }
});

it('opens a window again on the words the page has now, not on those of its own last Save', async () => {
  const world = new DeviceWorld();
  try {
    const { form: inWindow, page } = { form: formRowFields[0], page: fields.find(field => field.path === formRowFields[0].path)! };
    const ref = storyDocument(page);
    await world.seed(ref, initial.sermons);
    const mac = await world.device('mac'), editor = await mac.open(ref);
    mac.goOffline();
    await write(world, mac, inWindow, 1);
    await write(world, mac, page, 2);
    const form = editor.form(`field:${inWindow.path}`, [inWindow.form!]);
    await mac.run(() => form.begin());
    expect(inWindow.read(form.getState()!.value)).toBe('Words 2');
  } finally { world.dispose(); }
});
