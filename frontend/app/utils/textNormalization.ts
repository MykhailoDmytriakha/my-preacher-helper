/**
 * A TITLE'S FIRST LETTER, RAISED — only where the title opens with a word. Not where it opens with a number: the
 * number is its first word, and what follows stays as typed («3 вопроса», «1-ое путешествие», «2 Царств»). The rule
 * holds while typing too — a title is raised a letter at a time, so only what its first character shows can decide.
 */
export const capitalizeFirstLetter = (value: string): string => {
  // The old rule raised the first letter wherever it stood and stored «1-Ое путешествие», «9 Глав» (the owner,
  // 2026-12-05). A title stored so is not lowered here: its screens show it as stored, and an editor that showed
  // it lowered would save nothing — the person retypes it, and the retyped word is no longer raised.
  const first = /[\p{L}\p{N}]/u.exec(value);
  if (!first || /\p{N}/u.test(first[0])) return value;

  const firstLetterIndex = first.index;
  const firstLetter = first[0];
  const capitalizedFirstLetter = firstLetter.toLocaleUpperCase();
  if (firstLetter === capitalizedFirstLetter) return value;

  return `${value.slice(0, firstLetterIndex)}${capitalizedFirstLetter}${value.slice(firstLetterIndex + firstLetter.length)}`;
};

export const normalizeCapitalizedTitle = (value: string): string =>
  capitalizeFirstLetter(value).trim();

export function changedCapitalizedTitle(value: string, openingTitle: string): string | undefined {
  if (value === openingTitle) return undefined;
  const title = normalizeCapitalizedTitle(value);
  return title && title !== openingTitle ? title : undefined;
}
