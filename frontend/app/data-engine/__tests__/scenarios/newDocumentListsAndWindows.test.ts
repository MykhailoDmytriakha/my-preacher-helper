/** @jest-environment node */
import { listedFields, windowFields } from '@test-utils/newDocumentFields';
import { sameAsKnown, stories, type Step } from '@test-utils/twoDeviceStories';

/**
 * ONE PERSON, TWO DEVICES IN TURN: a document made without the network is edited from a list, from a window or by a switch
 * before the server answers its creation. Those edits are ordered like the edits of a document the server has long had.
 */
const fields = [...listedFields, ...windowFields];
describe('a document created without the network, changed from a list or a window', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(fields.flatMap(field => stories.map(example => ({ ...example, field, subject: field.name }))))(
    '$subject: $name', async ({ field, steps, winner }) => {
      const { expected, ...result } = await sameAsKnown(field, 'created', steps);
      if (!field.ownRule && !field.fewValues) expect(result).toMatchObject({ questions: [], stored: expected(winner), shown: expected(winner), unsent: [] });
    });

  it.each(fields)('$name: the first device has no time', async field => {
    await sameAsKnown(field, 'created', [['mac loses its clock'], ['mac edits', 1], ['mac edits', 2], ['mac delivers', 0], ['phone edits', 3], ['mac is online']]);
  });
  it.each(fields)('$name: the page is opened again between two edits', async field => {
    const edits: Step[] = [['mac edits', 1], ['mac reloads'], ['mac edits', 2], ['mac delivers', 0]];
    await sameAsKnown(field, 'created', [...edits, ['phone edits', 3], ['mac is online']]);
    const { questions } = await sameAsKnown(field, 'created', [...edits, ['mac is online']]);
    expect(questions).toEqual([]);
  });
  it.each(fields)('$name: one device alone without a time', async field => {
    const { questions } = await sameAsKnown(field, 'created', [['mac loses its clock'], ['mac edits', 1], ['mac edits', 2], ['mac edits', 5], ['mac is online']]);
    expect(questions).toEqual([]);
  });
});
