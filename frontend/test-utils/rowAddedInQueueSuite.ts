import { fields, formRowFields, switchFields } from '@test-utils/newDocumentFields';
import { shardOf } from '@test-utils/shard';
import { sameAsKnown, stories, type Step } from '@test-utils/twoDeviceStories';

/**
 * ONE PERSON, TWO DEVICES IN TURN: the edited row was added by a Save that was itself still waiting in the queue, in a
 * new document and in one the server already knows. Its edits are ordered like those of a row the server has long had.
 *
 * The cases of one row are the unit of a file: `rowAddedInQueueSuite(index, count)` runs the rows `index, index + count, ...`, so the
 * suite is split over `count` files (`rowAddedInQueue.test.ts`, `rowAddedInQueue.2.test.ts`, ...) and nothing is left out.
 */
const allRows = [...fields, ...formRowFields, ...switchFields.filter(field => field.collection === 'councils')];
const origins = ['created, its row added by the next Save', 'known, its row added by a queued Save'] as const;

export function rowAddedInQueueSuite(index: number, count: number) {
  const rows = shardOf(allRows, index, count);
  describe.each(origins)('a document %s', origin => {
    afterEach(() => jest.restoreAllMocks());

    it.each(rows.flatMap(field => stories.map(example => ({ ...example, field, subject: field.name }))))(
      '$subject: $name', async ({ field, steps, winner }) => {
        const { expected, ...result } = await sameAsKnown(field, origin, steps);
        if (!field.ownRule && !field.fewValues) expect(result).toMatchObject({ questions: [], stored: expected(winner), shown: expected(winner), unsent: [] });
      });

    it.each(rows)('$name: the first device has no time', async field => {
      await sameAsKnown(field, origin, [['mac loses its clock'], ['mac edits', 1], ['mac edits', 2], ['mac delivers', 0], ['phone edits', 3], ['mac is online']]);
    });
    // A page opened again without the network continues the same queue under another editor, and has no time of its own.
    it.each(rows)('$name: the page is opened again between two edits', async field => {
      const edits: Step[] = [['mac edits', 1], ['mac reloads'], ['mac edits', 2], ['mac delivers', 0]];
      await sameAsKnown(field, origin, [...edits, ['phone edits', 3], ['mac is online']]);
      const { questions } = await sameAsKnown(field, origin, [...edits, ['mac is online']]);
      if (!field.ownRule) expect(questions).toEqual([]);
    });
    it.each(rows)('$name: one device alone without a time', async field => {
      const { questions } = await sameAsKnown(field, origin, [['mac loses its clock'], ['mac edits', 1], ['mac edits', 2], ['mac edits', 5], ['mac is online']]);
      expect(questions).toEqual([]);
    });
  });
}
