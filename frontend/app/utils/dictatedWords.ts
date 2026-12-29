/** Dictated words go under what the field holds already, on a line of their own. */
export const withDictatedWords = (before: string, words: string): string => {
  const kept = before.replace(/\s+$/, '');
  return `${kept}${kept ? '\n' : ''}${words}`;
};
