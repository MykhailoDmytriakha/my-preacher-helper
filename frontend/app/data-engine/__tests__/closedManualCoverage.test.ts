import { canCheckClosedManualSave } from '../closedManualSave';

/**
 * BUG-20261202-refused-document-edit-offered-when-server-equal. A refused Save whose words the server already holds is closed by one action
 * ("Keep the server version") only for the forms listed here. Every other form still offers its retained copy through the ordinary choice.
 * The line between the two is this table; extending the shortcut to a form moves a line from `open` to `closed`.
 */
const closed: [string, string, string[][]][] = [
  ['sermons', 'title', [['title']]],
  ['sermons', 'verse', [['verse']]],
  ['sermons', 'sermon-metadata', [['title'], ['verse'], ['church'], ['preachDates']]],
  ['series', 'series-metadata', [['bookOrTopic'], ['description']]],
];
const open: [string, string, string[][]][] = [
  ['sermons', 'preparation', [['preparation', 'thesis', 'questionWord']]],
  ['sermons', 'preparation', [['preparation', 'authorIntent']]],
  ['sermons', 'church', [['church']]],
  ['groups', 'title', [['title']]],
  ['councils', 'title', [['title']]],
  ['studyNotes', 'title', [['title']]],
  ['prayerRequests', 'title', [['title']]],
  ['planTemplates', 'name', [['name']]],
];
it.each(closed)('%s / %s: the saved copy is checked and kept by one action', (collection, slot, selection) => {
  expect(canCheckClosedManualSave({ collection, id: 'document' }, slot, selection)).toBe(true);
});
it.each(open)('%s / %s: still offered through the ordinary choice', (collection, slot, selection) => {
  expect(canCheckClosedManualSave({ collection, id: 'document' }, slot, selection)).toBe(false);
});
