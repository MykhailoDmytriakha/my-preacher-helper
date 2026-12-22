import { alignSequences } from '@/utils/textAlignment';

const same = (left: string, right: string) => (left === right ? 1 : 0);
const drawn = (before: string, after: string, alike = same) => alignSequences([...before], [...after], alike)
  .map(([left, right]) => (left !== null && right !== null ? left : left !== null ? `-${left}` : `+${right}`)).join(' ');

describe('two sequences side by side', () => {
  it('keeps what stands in both and says what left before what came', () => {
    expect(drawn('abcd', 'axcd')).toBe('a -b +x c d');
    expect(drawn('', 'ab')).toBe('+a +b');
    expect(drawn('ab', '')).toBe('-a -b');
    expect(drawn('', '')).toBe('');
  });

  it('pairs the items that stand for each other most, not the first that could', () => {
    const near = (left: string, right: string) => (left === right ? 1 : left.toLowerCase() === right.toLowerCase() ? 0.6 : 0);
    expect(alignSequences(['a'], ['A', 'a'], near)).toEqual([[null, 'A'], ['a', 'a']]);
  });

  it('shows both sides whole when they are too long to compare', () => {
    const long = Array.from({ length: 600 }, (_, index) => String(index));
    const pairs = alignSequences(long, long, same);
    expect(pairs).toHaveLength(1200);
    expect(pairs.slice(0, 600).every(([, right]) => right === null)).toBe(true);
  });
});
