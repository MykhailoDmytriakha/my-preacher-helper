/**
 * One slice of a table of cases. The slices of one table, over `count` files, hold every case once and none twice, so a long suite can be
 * run by several workers; the names of the cases do not change.
 */
export const shardOf = <T>(items: readonly T[], index: number, count: number): T[] => items.filter((_, position) => position % count === index);
