// A hyphen, the typographic dashes and the minus sign people use between reference numbers.
// Each is one code unit, so a scanner can use normalized text and keep the original link offsets.
export const SCRIPTURE_RANGE_DASHES = '-‐‑‒–—−﹘﹣';
const RANGE_DASH = new RegExp(`[${SCRIPTURE_RANGE_DASHES}]`, 'gu');

export const normalizeScriptureDashes = (text: string): string => text.replace(RANGE_DASH, '-');

/** «1 - John» starts with a list marker. A glued name such as «1-John» is an established spelling. */
export const startsWithSeparatedBookNumber = (text: string): boolean =>
  /^\d+(?:[^\S\r\n]*\.[^\S\r\n]*-|[^\S\r\n]+-|-[^\S\r\n]+)[^\S\r\n]*\p{L}/u.test(normalizeScriptureDashes(text.trimStart()));
