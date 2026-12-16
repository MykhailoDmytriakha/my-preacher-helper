/**
 * THE EDIT PENCIL STANDS RIGHT AFTER THE LAST WORD, ON ITS LINE.
 *
 * A sermon's title and its verse are one flow of words with the pencil at the end. As a flex neighbour the pencil was
 * placed against the text's BOX: a title broken into two lines left it at the far right, level with the gap between the
 * lines, hundreds of pixels from the last word (the owner's iPad, 2026-12-15).
 *
 * The text keeps room for the pencil as padding at its end, which a browser never parts from the last word, and the
 * pencil steps back into that room by exactly its own width. So it adds nothing to the line: it can never fall alone
 * onto a new line, and a box as wide as its words does not break them for its sake.
 * The text element must be inline, with the pencil its next sibling; their parent carries the text's size, because the
 * pencil is centred on the parent's letters.
 */
export const TEXT_BEFORE_PENCIL = 'inline pe-8';
export const PENCIL_AFTER_TEXT = '-ms-7 inline-flex h-7 w-7 items-center justify-center align-middle';
