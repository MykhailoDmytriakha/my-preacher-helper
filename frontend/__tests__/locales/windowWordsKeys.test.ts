/** The sentences that keep the words of a vanished window on the screen exist in all three languages. */
const keys = [
  ['prayer', 'detail', 'goneWhileEditing'],
  ['hardQuestions', 'theme', 'goneWhileTyping'],
  ['hardQuestions', 'theme', 'goneCannotSave'],
  ['prayer', 'detail', 'goneCannotSave'],
  ['hardQuestions', 'draft', 'bringBackBasis'],
  ['careWord', 'ownTopic', 'goneWhileTyping'],
  ['dataSync', 'unsentWindowWords'],
  ['dataSync', 'unsentWindowWordsCopy'],
  ['dataSync', 'unsentWindowWordsCopied'],
  ['dataSync', 'unsentWindowWordsCopyFailed'],
];

describe.each(['en', 'ru', 'uk'])('locale %s', lang => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const translation = require(`../../locales/${lang}/translation.json`);
  it.each(keys)('has %s.%s', (...path) => {
    const value = path.reduce((node: any, key) => node?.[key], translation);
    expect(typeof value).toBe('string');
    expect(value.length).toBeGreaterThan(5);
  });
});
