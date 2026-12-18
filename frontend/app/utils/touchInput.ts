/** A touch made by an Apple Pencil, not a finger: Safari names it in `touchType` (not in the DOM's own `Touch` type). */
export const isStylus = (touch: Touch): boolean => (touch as Touch & { touchType?: string }).touchType === 'stylus';
